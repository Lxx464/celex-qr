import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { createLinkCheck, isPublicAddress } from '../linkcheck.mjs';

const requests = [];
let server;
let base;
before(async () => {
  server = http.createServer((req, res) => {
    requests.push([req.headers.host, req.url]);
    const [, status, location] = req.url.split('/');
    if (status === 'silent') return;
    if (status === 'drop' || (status === 'droponce' && requests.filter(([, url]) => url === req.url).length === 1)) return req.socket.destroy();
    res.writeHead(Number(status) || 200, location && { Location: decodeURIComponent(location) });
    res.end('x'.repeat(100000));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://site.example:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); });

const local = { resolve: async () => ['127.0.0.1'], isAllowed: () => true, isAllowedPort: () => true, timeout: 300 };

test('tells working from missing destinations', async () => {
  const state = createLinkCheck(local);
  for (const [path, expected] of [['200', 'ok'], ['403', 'ok'], ['429', 'ok'], ['503', 'ok'], ['404', 'missing'], ['410', 'missing'], ['500', 'unreachable'], ['silent', 'unreachable'], [`301/${encodeURIComponent('/404')}`, 'missing'], [`302/${encodeURIComponent('/200')}`, 'ok']]) {
    assert.equal(await state(`${base}/${path}`), expected, path);
  }
  assert.ok(requests.every(([host]) => host.startsWith('site.example:')));
});

test('asks once for a while and stops after a few redirects', async () => {
  const state = createLinkCheck(local);
  requests.length = 0;
  await state(`${base}/200`);
  await state(`${base}/200`);
  assert.equal(requests.length, 1);
  const loop = `${base}/301/${encodeURIComponent('')}`;
  assert.equal(await state(loop), 'ok');
  assert.ok(requests.length <= 7);
});

test('tries again before it warns about a dropped connection', async () => {
  const state = createLinkCheck(local);
  requests.length = 0;
  assert.equal(await state(`${base}/droponce`), 'ok');
  assert.equal(await state(`${base}/drop`), 'unreachable');
  assert.equal(requests.length, 4);
});

test('reports names that do not exist, but not trouble of its own', async () => {
  const failing = (code) => createLinkCheck({ ...local, resolve: async () => { throw Object.assign(new Error(), { code }); } });
  assert.equal(await failing('ENOTFOUND')('https://gone.example'), 'unreachable');
  assert.equal(await failing('EAI_AGAIN')('https://gone.example'), 'ok');
});

test('never connects to the network the server stands in', async () => {
  for (const address of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.168.178.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', 'fd00::1', '::ffff:192.168.0.1', '2001:db8::1']) assert.ok(!isPublicAddress(address), address);
  for (const address of ['1.1.1.1', '172.32.0.1', '192.169.0.1', '100.128.0.1']) assert.ok(isPublicAddress(address), address);

  requests.length = 0;
  const port = { isAllowedPort: () => true, timeout: 300 };
  assert.equal(await createLinkCheck({ ...port, resolve: async () => ['127.0.0.1'] })(`${base}/200`), 'unreachable');
  assert.equal(await createLinkCheck({ ...port, resolve: async () => ['1.1.1.1', '127.0.0.1'] })(`${base}/200`), 'unreachable', 'one private address is enough');
  assert.equal(await createLinkCheck(port)(`http://127.0.0.1:${server.address().port}/200`), 'unreachable');
  assert.equal(await createLinkCheck({ ...local, isAllowedPort: undefined })(`${base}/200`), 'ok', 'other ports are left alone');
  assert.equal(requests.length, 0);

  // A public page may redirect, but not to a private address.
  const names = { 'site.example': '127.0.0.1', 'router.example': '192.168.178.1' };
  const state = createLinkCheck({ ...local, resolve: async (host) => [names[host]], isAllowed: (address) => address === '127.0.0.1' });
  assert.equal(await state(`${base}/302/${encodeURIComponent('http://router.example/200')}`), 'unreachable');
  assert.equal(requests.length, 1);
});
