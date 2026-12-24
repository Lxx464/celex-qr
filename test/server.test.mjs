import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import dgram from 'node:dgram';
import http from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';
import { password, startServer } from './helpers.mjs';

let server;
before(async () => { server = await startServer(); });
after(() => server.stop());

async function call(method, route, { body, token, headers = {}, base = server.base } = {}) {
  const response = await fetch(base + route, {
    method, redirect: 'manual', body: body && JSON.stringify(body),
    headers: { Origin: base, ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }), ...headers },
  });
  const text = await response.text();
  return { status: response.status, headers: response.headers, text, body: response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null };
}
const draft = { target: 'example.org/menu', name: 'Speisekarte', shape: 'round', color: '#1d4ed8' };
const create = async (values) => (await call('POST', '/api/codes', { body: { ...draft, ...values } })).body;
async function signIn(base = server.base) {
  const response = await call('POST', '/api/login', { body: { password }, base });
  return { Cookie: response.headers.get('set-cookie').split(';')[0], 'X-CSRF-Token': response.body.csrf };
}

test('the destination changes while the address in the code stays the same', async () => {
  const admin = await signIn();
  const created = await call('POST', '/api/codes', { body: draft, headers: admin });
  assert.equal(created.status, 201);
  const { slug, link } = created.body;
  assert.equal(link, `${server.base}/${slug}`);

  const first = await call('GET', '/' + slug);
  assert.equal(first.status, 302);
  assert.equal(first.headers.get('location'), 'https://example.org/menu');
  assert.equal(first.headers.get('cache-control'), 'no-store');

  const changed = await call('PATCH', '/api/code', { body: { target: 'https://example.org/new' }, headers: { ...admin, 'X-Code': slug } });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.link, link);
  assert.equal(changed.body.name, 'Speisekarte');
  assert.equal((await call('GET', '/' + slug.toUpperCase())).headers.get('location'), 'https://example.org/new');
  assert.equal((await call('GET', '/api/code', { headers: { ...admin, 'X-Code': slug } })).body.scans, 2);
});

test('codes made by visitors show the destination first', async () => {
  const { slug } = await create({ target: 'https://example.org/?q="><script>alert(1)</script>{{report}}' });
  const response = await call('GET', '/' + slug, { headers: { 'Accept-Language': 'de' } });
  assert.equal(response.status, 200);
  assert.match(response.text, /Dieser Code führt zu/);
  assert.match(response.text, /<strong>example\.org<\/strong>/);
  assert.ok(!response.text.includes('<script>alert'));
  assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
});

test('an edit link controls exactly one code', async () => {
  const [a, b] = [await create(), await create()];
  assert.equal((await call('PATCH', '/api/code', { token: a.token, body: { target: 'other.example.net' } })).body.target, 'https://other.example.net/');
  assert.equal((await call('GET', '/api/code', { token: b.token })).body.target, 'https://example.org/menu');
  assert.equal((await call('GET', '/api/code', { token: 'x'.repeat(43) })).status, 404);
  assert.equal((await call('GET', '/api/code', { headers: { 'X-Code': b.slug } })).status, 401);
  assert.equal((await call('PATCH', '/api/code', { token: a.token, body: { paused: true }, headers: { Origin: 'https://evil.example' } })).status, 403);

  assert.equal((await call('PATCH', '/api/code', { token: a.token, body: { paused: true } })).body.paused, true);
  assert.equal((await call('GET', '/' + a.slug)).status, 404);
  assert.equal((await call('DELETE', '/api/code', { token: a.token, body: {} })).status, 200);
  assert.equal((await call('GET', '/api/code', { token: a.token })).status, 404);
});

test('invalid values are rejected when creating and when editing', async () => {
  const { token } = await create();
  for (const [values, error] of [
    [{ target: 'javascript:alert(1)' }, 'errScheme'], [{ target: server.base }, 'errPrivate'], [{ name: 'x'.repeat(81) }, 'errName'],
    [{ color: '#e1ff24' }, 'errColor'], [{ color: '"/><script>' }, 'errColor'], [{ shape: 'star' }, 'errGeneric'],
  ]) {
    assert.equal((await call('PATCH', '/api/code', { token, body: values })).body.error, error);
    assert.equal((await create(values)).error, error);
  }
});

test('the administrator blocks codes and domains', async () => {
  const code = await create({ target: 'shop.phishing.example.net' });
  assert.equal((await call('POST', '/api/report', { body: { slug: code.slug } })).status, 200);
  assert.equal((await call('GET', '/api/admin/codes')).status, 401);

  await server.restart(); // resets the per-minute limits, codes stay
  const admin = await signIn();
  const moderate = (action, headers = admin) => call('POST', `/api/admin/code/${code.slug}`, { body: { action }, headers });
  const { codes, reported } = (await call('GET', '/api/admin/codes?filter=reported', { headers: admin })).body;
  assert.equal(reported, 1);
  assert.deepEqual(codes.map((c) => c.slug), [code.slug]);
  assert.ok(!JSON.stringify(codes).includes(code.token));

  assert.equal((await moderate('block', { Cookie: admin.Cookie })).status, 403);
  await moderate('block');
  assert.equal((await call('GET', '/' + code.slug)).status, 410);
  assert.equal((await call('PATCH', '/api/code', { token: code.token, body: { target: 'example.org' } })).body.error, 'errCodeBlocked');
  assert.equal((await call('DELETE', '/api/code', { token: code.token, body: {} })).status, 403);
  await moderate('unblock');
  assert.equal((await call('GET', '/' + code.slug)).status, 200);

  await call('POST', '/api/admin/hosts', { body: { host: 'phishing.example.net', blocked: true }, headers: admin });
  assert.equal((await call('GET', '/' + code.slug)).status, 410);
  assert.equal((await create({ target: 'https://phishing.example.net/x' })).error, 'errBlockedHost');
  assert.equal((await create({ target: 'https://example.net' })).target, 'https://example.net/');
  await call('POST', '/api/admin/hosts', { body: { host: 'phishing.example.net', blocked: false }, headers: admin });
  assert.equal((await call('GET', '/' + code.slug)).status, 200);

  // The administrator may remove other people's codes but not redirect them.
  assert.equal((await call('PATCH', '/api/code', { body: { target: 'example.org' }, headers: { ...admin, 'X-Code': code.slug } })).status, 404);
  await call('POST', '/api/logout', { headers: admin });
  assert.equal((await call('GET', '/api/admin/codes', { headers: admin })).status, 401);
});

test('refuses known phishing domains, also when they turn bad later', async () => {
  // A tiny DNS server: answers 0.0.0.0 for flagged names and 192.0.2.1 for all others.
  const flagged = new Set(['bad.example.net']);
  const dns = dgram.createSocket('udp4');
  dns.on('message', (query, client) => {
    const labels = [];
    let end = 12;
    for (; query[end]; end += query[end] + 1) labels.push(query.toString('ascii', end + 1, end + 1 + query[end]));
    const question = query.subarray(12, end + 5);
    const header = Buffer.from([query[0], query[1], 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0]);
    const answer = Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, ...(flagged.has(labels.join('.')) ? [0, 0, 0, 0] : [192, 0, 2, 1])]);
    dns.send(Buffer.concat([header, question, answer]), client.port, client.address);
  });
  await new Promise((resolve) => dns.bind(0, '127.0.0.1', resolve));
  const settings = { THREAT_DNS: `127.0.0.1:${dns.address().port}` };
  await server.restart(settings);
  assert.equal((await create({ target: 'bad.example.net/login' })).error, 'errBlockedHost');
  const { slug, token } = await create({ target: 'later.example.net' });
  assert.equal((await call('GET', '/' + slug)).status, 200);
  assert.equal((await call('PATCH', '/api/code', { token, body: { target: 'bad.example.net' } })).body.error, 'errBlockedHost');
  flagged.add('later.example.net');
  await server.restart(settings); // empties the cache, which otherwise lasts an hour
  assert.equal((await call('GET', '/' + slug)).status, 410);
  assert.equal((await call('GET', '/api/code', { token })).body.blocked, true);
  dns.close();
  await server.restart({ THREAT_DNS: '127.0.0.1:9' });
  assert.equal((await call('GET', '/' + slug)).status, 200, 'an unreachable resolver must not stop working codes');
});

test('one bad address in a schedule or on a page blocks the whole code', async () => {
  await server.restart();
  const admin = await signIn();
  const block = (blocked) => call('POST', '/api/admin/hosts', { body: { host: 'later.example.net', blocked }, headers: admin });
  const rule = { days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', until: '00:00', target: 'later.example.net' };
  const timed = await create();
  const change = async (schedule) => (await call('PATCH', '/api/code', { token: timed.token, body: { schedule, zone: 'UTC' } })).body;
  await change([rule]);
  const codes = [timed, await create({ target: undefined, page: { title: 'Links', links: [{ label: 'Bank', target: 'later.example.net' }] } })];
  for (const { slug } of codes) assert.equal((await call('GET', '/' + slug)).status, 200);
  await block(true);
  for (const { slug, token } of codes) {
    assert.equal((await call('GET', '/' + slug)).status, 410);
    assert.equal((await call('GET', '/api/code', { token })).body.blocked, true);
  }
  assert.equal((await change([rule])).error, 'errBlockedHost');
  assert.equal((await create({ target: undefined, page: { title: 'Links', links: [{ target: 'later.example.net' }] } })).error, 'errBlockedHost');
  assert.equal((await change([{ ...rule, target: 'javascript:alert(1)' }])).error, 'errScheme');
  await block(false);
});

test('a schedule replaces the destination for a while', async () => {
  const { slug, token } = await create();
  const always = { days: [1, 2, 3, 4, 5, 6, 7], from: '00:00', until: '00:00', target: 'example.org/now' };
  const past = { from: '', until: '2020-01-01T00:00', target: 'example.org/before' };
  const change = async (body) => (await call('PATCH', '/api/code', { token, body })).body;
  const shown = async () => /<p class="cx-value">([^<]*)/.exec((await call('GET', '/' + slug)).text)[1];
  assert.equal((await change({ schedule: [past], zone: 'Europe/Berlin' })).activeRule, -1);
  assert.equal(await shown(), 'https://example.org/menu');
  const view = await change({ schedule: [always, past], zone: 'Europe/Berlin' });
  assert.deepEqual([view.activeRule, view.zone, view.schedule[0].target, view.target], [1, 'Europe/Berlin', 'https://example.org/before', 'https://example.org/menu']);
  assert.equal(await shown(), 'https://example.org/now');
  assert.equal((await change({ schedule: [{ ...always, days: [] }], zone: 'Europe/Berlin' })).error, 'errDays');
  assert.equal((await change({ schedule: [] })).schedule.length, 0);
  assert.equal(await shown(), 'https://example.org/menu');
});

test('a page shows what its creator typed and nothing more', async () => {
  const page = {
    title: '<b>{{password}}</b> & Co', text: '<script>alert(1)</script>\n{{pageTitle}}', links: [{ label: '"><img src=x>', target: 'example.org/?a=1&b="x"' }, { label: '', target: 'example.com' }],
    wifi: { name: '<Gast>', password: 'geheim "123"' }, contact: { name: 'Mara Berg', company: '', phone: '+49 (151) 123-456', email: 'mara@example.org', address: '' },
  };
  const { slug, token, target } = await create({ target: undefined, page });
  assert.equal(target, '');
  const { status, text } = await call('GET', '/' + slug, { headers: { 'Accept-Language': 'en' } });
  assert.equal(status, 200);
  assert.ok(!/<b>|<img src=x|<script>alert|value="[^"]*"123/.test(text));
  assert.ok(text.includes('{{password}}') && text.includes('\n{{pageTitle}}'), 'typed braces are not filled in');
  assert.match(text, /<title>[^<]*&#60;b&#62;/);
  assert.match(text, /href="https:\/\/example.org\/\?a=1&#38;b=%22x%22"/);
  assert.match(text, /href="tel:\+49151123456"/);
  assert.match(text, /id="report"/);
  const file = await call('GET', `/${slug}.vcf`);
  assert.deepEqual([file.status, file.headers.get('content-type')], [200, 'text/vcard; charset=utf-8']);
  assert.match(file.text, /FN:Mara Berg/);
  assert.equal((await call('GET', '/api/code', { token })).body.scans, 1, 'saving the contact is not another scan');
  assert.match((await call('GET', '/api/admin/codes?q=Mara', { headers: await signIn() })).text, new RegExp(slug));

  const change = async (body) => (await call('PATCH', '/api/code', { token, body })).body;
  assert.equal((await change({ page: { ...page, links: [{ target: 'ftp://example.org' }] } })).error, 'errScheme');
  assert.equal((await change({ page: { title: 'Nur Titel' } })).page.contact, null);
  assert.equal((await call('GET', `/${slug}.vcf`)).status, 404);
  assert.equal((await change({ target: 'example.org' })).page, null);
  assert.equal((await change({ page })).target, '');
  await call('PATCH', '/api/code', { token, body: { paused: true } });
  assert.equal((await call('GET', `/${slug}.vcf`)).status, 404);
});

test('checking destinations needs the edit link and can be switched off', async () => {
  await server.restart();
  const { token } = await create();
  assert.equal((await call('GET', '/api/check')).status, 401);
  assert.deepEqual((await call('GET', '/api/check', { token })).body, {});
});

test('a database from version 0.1 keeps its codes', async () => {
  await server.restart();
  const { slug, token } = await create();
  await server.stopChild();
  const db = new DatabaseSync(path.join(server.data, 'qr.sqlite'));
  for (const column of ['schedule', 'zone', 'page']) db.exec(`ALTER TABLE codes DROP COLUMN ${column}`);
  db.close();
  await server.start();
  assert.equal((await call('GET', '/' + slug)).status, 200);
  const { body } = await call('GET', '/api/code', { token });
  assert.deepEqual([body.schedule, body.page, body.target], [[], null, 'https://example.org/menu']);
});

test('limits creation and wrong passwords', async () => {
  await server.restart();
  assert.equal((await call('POST', '/api/login', { body: { password: 'wrong' } })).status, 401);
  const statuses = [];
  for (let i = 0; i < 16; i++) statuses.push((await call('POST', '/api/codes', { body: draft })).status);
  assert.deepEqual([statuses[14], statuses[15]], [201, 429]);
  await server.restart({ MAX_CODES: '1' });
  assert.equal((await create()).error, 'errFull');
});

test('without public creation only the administrator creates codes, existing ones keep working', async () => {
  await server.restart();
  const { slug, token } = await create();
  await server.restart({ PUBLIC_CREATE: '0', PUBLIC_NOTICE: '0' });
  assert.equal((await call('GET', '/')).headers.get('location'), '/admin');
  assert.equal((await call('POST', '/api/codes', { body: draft })).status, 403);
  assert.equal((await call('GET', '/' + slug)).status, 302);
  assert.equal((await call('GET', '/api/code', { token })).status, 200);
  const admin = await signIn();
  assert.equal((await call('GET', '/', { headers: admin })).status, 200);
  assert.equal((await call('POST', '/api/codes', { body: draft, headers: admin })).status, 201);
});

test('unused public codes expire, own and recently scanned ones stay', async () => {
  await server.restart();
  const [old, scanned] = [await create(), await create()];
  const own = (await call('POST', '/api/codes', { body: draft, headers: await signIn() })).body;
  const db = new DatabaseSync(path.join(server.data, 'qr.sqlite'));
  db.exec('UPDATE codes SET updated=1000, created=1000');
  db.close();
  await call('GET', '/' + scanned.slug);
  await server.restart();
  assert.equal((await call('GET', '/' + old.slug)).status, 404);
  assert.equal((await call('GET', '/' + scanned.slug)).status, 200);
  assert.equal((await call('GET', '/' + own.slug)).status, 302);
});

test('pages, foreign hosts and optional legal pages', async () => {
  assert.equal((await call('GET', '/imprint')).status, 404);
  mkdirSync(path.join(server.data, 'legal'));
  writeFileSync(path.join(server.data, 'legal/imprint.html'), '<section><h1>Beispiel GmbH</h1></section>');
  await server.restart();
  assert.match((await call('GET', '/imprint')).text, /Beispiel GmbH/);
  const page = await call('GET', '/?lang=en', { headers: { 'Accept-Language': 'de' } });
  assert.match(page.text, /<html lang="en">[\s\S]*Your code leads to[\s\S]*href="\/imprint\?lang=en"/);
  assert.ok(!/\{\{|<!--/.test(page.text));
  assert.equal((await call('GET', '/static/../server.mjs')).status, 404);
  const status = await new Promise((resolve) => http.get(server.base + '/', { headers: { Host: 'evil.example' } }, (response) => { response.resume(); resolve(response.statusCode); }));
  assert.equal(status, 404);
});
