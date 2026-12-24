import http from 'node:http';
import { createHash, randomBytes, randomInt, scrypt, scryptSync, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { createReadStream, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkPage, checkSchedule, plainText, vCard } from './content.mjs';
import { HttpError, fail } from './errors.mjs';
import { createLinkCheck } from './linkcheck.mjs';
import { checkTarget, coveringHosts, normalizeHost } from './targets.mjs';
import { createThreatCheck } from './threats.mjs';
import { messages, pickLanguage } from './public/i18n.mjs';
import { SHAPES, isReadableColor } from './public/qr.mjs';
import { activeRule } from './public/schedule.mjs';

process.umask(0o077);
const env = process.env;
const root = path.dirname(fileURLToPath(import.meta.url));
const DAY = 86400000;

// --- configuration ----------------------------------------------------------

function intEnv(name, fallback, min, max) {
  const n = Number(env[name] ?? fallback);
  if (!Number.isSafeInteger(n) || n < min || n > max) throw new Error(`Invalid ${name}`);
  return n;
}
function originEnv(name, fallback) {
  const value = env[name] || fallback;
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value) throw new Error(`${name} must be an origin without trailing slash`);
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) throw new Error(`${name} requires HTTPS outside loopback`);
  return url;
}
const ORIGIN = originEnv('ORIGIN', 'http://127.0.0.1:8788');
const publicCreate = env.PUBLIC_CREATE === '1';
const publicNotice = env.PUBLIC_NOTICE !== '0';
const isThreat = createThreatCheck(env.THREAT_DNS || '1.1.1.2');
const linkState = env.LINK_CHECK === '0' ? null : createLinkCheck();
const maxCodes = intEnv('MAX_CODES', 5000, 1, 1000000);
// Codes made by visitors are removed after this long without a scan or an edit.
const UNUSED_LIFETIME = 730 * DAY;

const adminPassword = env.ADMIN_PASSWORD || '';
const passwordLength = Array.from(adminPassword).length;
if (passwordLength < 16 || passwordLength > 256) throw new Error('ADMIN_PASSWORD must be 16–256 characters');
const scryptAsync = promisify(scrypt);
const passwordSalt = randomBytes(32);
const passwordHash = scryptSync(adminPassword, passwordSalt, 32);

// --- storage ----------------------------------------------------------------

const dataDir = path.resolve(env.DATA_DIR || path.join(root, 'data'));
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const db = new DatabaseSync(path.join(dataDir, 'qr.sqlite'));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS codes(
  slug TEXT PRIMARY KEY, token_hash TEXT UNIQUE NOT NULL, owner TEXT NOT NULL CHECK(owner IN ('admin','public')),
  target TEXT NOT NULL, name TEXT NOT NULL, shape TEXT NOT NULL, color TEXT NOT NULL,
  paused INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0,
  scans INTEGER NOT NULL DEFAULT 0, last_scan INTEGER, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS daily_scans(slug TEXT NOT NULL REFERENCES codes(slug) ON DELETE CASCADE, day INTEGER NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(slug, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS blocked_hosts(host TEXT PRIMARY KEY, created INTEGER NOT NULL);`);
// Added in 0.2.0. A code with a page has an empty target.
const columns = db.prepare('PRAGMA table_info(codes)').all().map((column) => column.name);
for (const [name, type] of [['schedule', "TEXT NOT NULL DEFAULT '[]'"], ['zone', "TEXT NOT NULL DEFAULT ''"], ['page', 'TEXT']]) {
  if (!columns.includes(name)) db.exec(`ALTER TABLE codes ADD COLUMN ${name} ${type}`);
}

const now = () => Date.now();
const today = () => Math.floor(now() / DAY);
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const isToken = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

// No characters that look alike in print. Routes such as /privacy contain an "i" and cannot collide.
const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz';
const slugPattern = new RegExp(`^[${ALPHABET}]{7}$`);
const newSlug = () => Array.from({ length: 7 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');

const parsed = (row) => row && { ...row, schedule: JSON.parse(row.schedule), page: row.page && JSON.parse(row.page) };
const findCode = (slug) => (slugPattern.test(slug) ? parsed(db.prepare('SELECT * FROM codes WHERE slug=?').get(slug)) : undefined);
const isBlockedHost = (host) => coveringHosts(host).some((h) => db.prepare('SELECT 1 FROM blocked_hosts WHERE host=?').get(h));

/** Every address a code can lead to: now, at other times or from its page. */
const destinations = ({ target, schedule, page }) => [...(page ? page.links.map((link) => link.target) : [target]), ...schedule.map((rule) => rule.target)];
async function isBlockedTarget(target, owner) {
  const host = normalizeHost(new URL(target).hostname);
  return isBlockedHost(host) || (owner === 'public' && await isThreat(host));
}
/** Checked on every scan as well, because many domains turn bad only after the code was made. One bad address blocks the whole code. */
async function leadsToBlocked(code) {
  return (await Promise.all(destinations(code).map((target) => isBlockedTarget(target, code.owner)))).includes(true);
}

function countScan(slug) {
  db.prepare('UPDATE codes SET scans=scans+1, last_scan=? WHERE slug=?').run(now(), slug);
  db.prepare('INSERT INTO daily_scans VALUES(?,?,1) ON CONFLICT(slug, day) DO UPDATE SET count=count+1').run(slug, today());
}

const sessions = new Map();
const rates = new Map();
function cleanup() {
  db.prepare("DELETE FROM codes WHERE owner='public' AND MAX(updated, COALESCE(last_scan, 0)) < ?").run(now() - UNUSED_LIFETIME);
  db.prepare('DELETE FROM daily_scans WHERE day < ?').run(today() - 31);
  for (const [key, session] of sessions) if (session.expires <= now()) sessions.delete(key);
  for (const [key, rate] of rates) if (rate.until <= now()) rates.delete(key);
}
cleanup();
setInterval(cleanup, 3600000).unref();

// --- requests ---------------------------------------------------------------

function throttle(name, max) {
  let rate = rates.get(name);
  if (!rate || rate.until <= now()) rates.set(name, rate = { hits: 0, until: now() + 60000 });
  if (++rate.hits > max) fail(429, 'errBusy');
}
function sameOrigin(req) {
  if (req.headers.origin !== ORIGIN.origin) fail(403, 'errGeneric');
}
async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') fail(415, 'errGeneric');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 49152) fail(413, 'errGeneric');
    chunks.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { fail(400, 'errGeneric'); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, 'errGeneric');
  return body;
}

const cookieName = ORIGIN.protocol === 'https:' ? '__Host-celex_qr' : 'celex_qr';
function setSessionCookie(res, value, maxAge) {
  res.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${ORIGIN.protocol === 'https:' ? '; Secure' : ''}`);
}
function getSession(req) {
  const prefix = cookieName + '=';
  const value = (req.headers.cookie || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(prefix))?.slice(prefix.length);
  if (!isToken(value)) return null;
  const session = sessions.get(sha256(value));
  return session && session.expires > now() ? session : null;
}
function requireAdmin(req, write = false) {
  const session = getSession(req);
  if (!session) fail(401, 'errSignIn');
  if (write) {
    sameOrigin(req);
    if (req.headers['x-csrf-token'] !== session.csrf) fail(403, 'errSignIn');
  }
  return session;
}

/** Edit link holders reach their code by token, the administrator reaches own codes by slug. */
function editableCode(req, write) {
  if (write) sameOrigin(req);
  const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '')?.[1];
  if (token) return parsed(db.prepare('SELECT * FROM codes WHERE token_hash=?').get(sha256(token))) || fail(404, 'errEditLink');
  requireAdmin(req, write);
  const code = findCode(req.headers['x-code'] || '');
  if (code?.owner !== 'admin') fail(404, 'errEditLink');
  return code;
}

async function validTarget(raw, owner) {
  const result = checkTarget(raw, ORIGIN.hostname);
  if (result.error) fail(400, result.error);
  if (await isBlockedTarget(result.url, owner)) fail(400, 'errBlockedHost');
  return result.url;
}
const withValidTargets = (entries, owner) => Promise.all(entries.map(async (entry) => ({ ...entry, target: await validTarget(entry.target, owner) })));
/** A code leads either to an address or to a page of its own. */
async function validContent({ target, page }, owner) {
  if (page === undefined) return { target: await validTarget(target, owner), page: null };
  const checked = checkPage(page);
  return { target: '', page: { ...checked, links: await withValidTargets(checked.links, owner) } };
}
const validName = (raw) => plainText(raw, 80, 'errName');
const validShape = (shape) => (SHAPES.includes(shape) ? shape : fail(400, 'errGeneric'));
const validColor = (color) => (isReadableColor(color) ? color.toLowerCase() : fail(400, 'errColor'));

async function codeView(code) {
  const since = (days) => db.prepare('SELECT COALESCE(SUM(count), 0) AS n FROM daily_scans WHERE slug=? AND day>?').get(code.slug, today() - days).n;
  return {
    slug: code.slug, link: `${ORIGIN.origin}/${code.slug}`, target: code.target, page: code.page, name: code.name, shape: code.shape, color: code.color,
    schedule: code.schedule, zone: code.zone, activeRule: activeRule(code.schedule, code.zone),
    paused: Boolean(code.paused), blocked: Boolean(code.blocked) || await leadsToBlocked(code),
    notice: code.owner === 'public' && publicNotice, public: code.owner === 'public',
    scans: code.scans, scans7: since(7), scans30: since(30), lastScan: code.last_scan, created: code.created,
  };
}

// --- pages ------------------------------------------------------------------

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// Optional operator pages: HTML fragments kept outside the repository, read once at startup.
const legalPages = new Map();
for (const [route, file, label] of [['/imprint', 'imprint.html', 'imprint'], ['/privacy', 'privacy.html', 'privacy']]) {
  try { legalPages.set(route, { label, content: readFileSync(path.join(dataDir, 'legal', file), 'utf8') }); }
  catch (e) { if (e.code !== 'ENOENT') console.error(`Legal page ${file} could not be read:`, e.code || e.name); }
}

const layout = readFileSync(path.join(root, 'public/layout.html'), 'utf8');
const confirmDialog = readFileSync(path.join(root, 'public/confirm.html'), 'utf8');
const kindSwitch = readFileSync(path.join(root, 'public/kind.html'), 'utf8');
const templates = new Map(['studio', 'edit', 'admin'].map((name) => [name, readFileSync(path.join(root, `public/${name}.html`), 'utf8').replace('<!--confirm-->', confirmDialog).replace('<!--kind-->', kindSwitch)]));

const languageOf = (req) => pickLanguage(new URL(req.url, ORIGIN).searchParams.get('lang'), req.headers['accept-language']);

/** Fills {{key}} from the messages and keeps everything else as written. */
function render(res, status, req, { content, title, ownTitle, name = 'plain', script = '', values = {} }) {
  const url = new URL(req.url, ORIGIN);
  const lang = languageOf(req);
  const text = messages[lang];
  const fill = (html) => html.replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? text[key] ?? '');
  const legal = [...legalPages].map(([route, page]) => `<a href="${route}?lang=${lang}" target="_blank" rel="noopener">${text[page.label]}</a>`).join('');
  const link = (code, label) => `<a href="${escapeHtml(url.pathname)}?lang=${code}" hreflang="${code}" lang="${code}"${code === lang ? ' aria-current="true"' : ''}>${label}</a>`;
  const parts = {
    lang, name, home: `/?lang=${lang}`, languageLabel: text.language, title: escapeHtml(ownTitle ?? text[title]),
    languages: link('de', 'Deutsch') + link('en', 'English'),
    script: script && `<script type="module" src="/static/${script}"></script>`,
    footer: legal && `<footer class="site-footer cx-shell"><nav aria-label="${text.legal}">${legal}</nav></footer>`,
    content: fill(content),
  };
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Language': lang, Vary: 'Accept-Language' });
  res.end(layout.replace(/<!--(\w+)-->/g, (_, key) => parts[key]));
}
const page = (res, req, name, title) => render(res, 200, req, { content: templates.get(name), title, name, script: `${name}.js` });
function messagePage(res, req, status, key) {
  render(res, status, req, { title: `${key}Title`, content: `<section class="message cx-stack"><h1 class="cx-title">{{${key}Title}}</h1><p class="cx-muted">{{${key}Text}}</p></section>` });
}

const reportRow = '<div class="report"><p class="cx-muted">{{reportHint}}</p><button type="button" class="cx-btn" id="report" data-slug="{{slug}}">{{report}}</button><span id="report-status" role="status"></span></div>';

function noticePage(res, req, code, target) {
  const url = new URL(target);
  render(res, 200, req, {
    title: 'leads', name: 'notice', script: 'notice.js',
    values: { host: escapeHtml(url.host), url: escapeHtml(target), slug: code.slug, reportHint: messages[languageOf(req)].noticeText },
    content: `<section class="cx-stack">
      <h1 class="cx-title">{{leads}} <strong>{{host}}</strong></h1>
      <a class="cx-btn" data-kind="primary" href="{{url}}" rel="noreferrer nofollow">{{noticeGo}}</a>
      <p class="cx-value">{{url}}</p>
      ${reportRow}
    </section>`,
  });
}

/** A code's own page. Everything on it was typed by its creator, so all of it is escaped and links show where they lead. */
function miniPage(res, req, { slug, owner, page: { title, text, links, wifi, contact } }) {
  const rows = (entries) => `<dl class="rows">${entries.filter(([, value]) => value).map(([label, value]) => `<div class="cx-row stacked"><dt>{{${label}}}</dt><dd>${value}</dd></div>`).join('')}</dl>`;
  const copyable = (label, key) => `<span class="with-copy"><input readonly aria-label="{{${label}}}" value="{{${key}}}"><button type="button" class="cx-btn copy">{{copy}}</button></span>`;
  // Cloudflare would otherwise hide mail addresses behind a script.
  const content = `<!--email_off--><article class="cx-stack">
    <h1 class="cx-title">{{pageTitle}}</h1>
    ${text && '<p class="page-text">{{pageText}}</p>'}
    ${links.length ? `<ul class="page-links">${links.map((link, i) => `<li><a class="cx-panel" href="{{link${i}}}" rel="noreferrer nofollow"><strong>{{label${i}}}</strong><span class="cx-value">{{host${i}}}</span></a></li>`).join('')}</ul>` : ''}
    ${wifi ? `<section><h2>{{wifi}}</h2>${rows([['wifiName', copyable('wifiName', 'ssid')], ['password', wifi.password && copyable('password', 'wifiPassword')]])}</section>` : ''}
    ${contact ? `<section><h2>{{contact}}</h2>${rows([['name', '{{contactName}}'], ['company', '{{contactCompany}}'], ['phone', '{{contactPhone}}'], ['email', '{{contactEmail}}'], ['address', '{{contactAddress}}']].filter(([label]) => contact[label]))}
      <p class="cx-actions"><a class="cx-btn" data-kind="primary" href="/${slug}.vcf">{{saveContact}}</a></p></section>` : ''}
    ${owner === 'public' ? reportRow : ''}
  </article><!--/email_off-->`;
  const values = { slug, pageTitle: escapeHtml(title), pageText: escapeHtml(text), reportHint: messages[languageOf(req)].pageNotice };
  links.forEach((link, i) => {
    const { host } = new URL(link.target);
    Object.assign(values, { [`link${i}`]: escapeHtml(link.target), [`label${i}`]: escapeHtml(link.label || host), [`host${i}`]: escapeHtml(host) });
  });
  if (wifi) Object.assign(values, { ssid: escapeHtml(wifi.name), wifiPassword: escapeHtml(wifi.password) });
  if (contact) {
    const linked = (scheme, value, address = value) => `<a href="${scheme}:${escapeHtml(address)}">${escapeHtml(value)}</a>`;
    Object.assign(values, {
      contactName: escapeHtml(contact.name), contactCompany: escapeHtml(contact.company), contactAddress: escapeHtml(contact.address),
      contactPhone: linked('tel', contact.phone, contact.phone.replace(/[^+\d]/g, '')), contactEmail: linked('mailto', contact.email),
    });
  }
  render(res, 200, req, { ownTitle: title, name: 'mini', script: 'notice.js', content, values });
}

function contactFile(res, { contact }) {
  res.writeHead(200, { 'Content-Type': 'text/vcard; charset=utf-8', 'Content-Disposition': 'inline; filename="contact.vcf"' });
  res.end(vCard(contact));
}

async function follow(req, res, code, asContact) {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (!code) return messagePage(res, req, 404, 'missing');
  if (code.blocked || await leadsToBlocked(code)) return messagePage(res, req, 410, 'blocked');
  if (code.paused) return messagePage(res, req, 404, 'paused');
  if (asContact) return code.page?.contact ? contactFile(res, code.page) : messagePage(res, req, 404, 'missing');
  // Neither a preloaded page nor a switched language is another scan.
  if (req.method === 'GET' && !/prefetch/.test(req.headers['sec-purpose'] || '') && !req.url.includes('?lang=')) countScan(code.slug);
  const target = code.schedule[activeRule(code.schedule, code.zone)]?.target ?? code.target;
  if (!target) return miniPage(res, req, code);
  if (code.owner === 'public' && publicNotice) return noticePage(res, req, code, target);
  // Temporary on purpose: browsers must ask again, otherwise a changed destination would not reach them.
  res.writeHead(302, { Location: target });
  res.end();
}

const staticFiles = new Map([
  ...['theme.js', 'studio.js', 'edit.js', 'edit-page.mjs', 'edit-schedule.mjs', 'edit-print.mjs', 'admin.js', 'notice.js', 'common.mjs', 'i18n.mjs', 'qr.mjs', 'print.mjs', 'glyphs.mjs', 'vendor/qrcode.mjs'].map((name) => [name, 'text/javascript; charset=utf-8']),
  ['celex.css', 'text/css; charset=utf-8'], ['style.css', 'text/css; charset=utf-8'], ['celex-mark.svg', 'image/svg+xml'],
  ...['inter-brand-regular', 'inter-brand-bold', 'martian-mono-875', 'martian-mono-875-ext'].map((name) => [`fonts/${name}.woff2`, 'font/woff2']),
  ...['fonts/OFL-inter.txt', 'fonts/OFL-martian-mono.txt', 'vendor/qrcode-LICENSE.txt'].map((name) => [name, 'text/plain; charset=utf-8']),
].map(([name, type]) => [`/static/${name}`, { name, type }]));

// --- API --------------------------------------------------------------------

let loginRunning = false;
async function login(req, res) {
  sameOrigin(req);
  throttle('login', 15);
  const { password } = await readJson(req);
  if (typeof password !== 'string' || Array.from(password).length > 256) fail(400, 'errPassword');
  if (loginRunning) fail(429, 'errBusy');
  loginRunning = true;
  let candidate;
  try { candidate = await scryptAsync(password, passwordSalt, 32); } finally { loginRunning = false; }
  if (!timingSafeEqual(candidate, passwordHash)) fail(401, 'errPassword');
  if (sessions.size >= 64) fail(429, 'errBusy');
  const token = newToken();
  const csrf = newToken();
  sessions.set(sha256(token), { csrf, expires: now() + 12 * 3600000 });
  setSessionCookie(res, token, 43200);
  return { csrf };
}

async function createCode(req) {
  sameOrigin(req);
  const session = getSession(req);
  const admin = Boolean(session) && req.headers['x-csrf-token'] === session.csrf;
  if (!admin && !publicCreate) fail(403, 'errSignIn');
  if (!admin) throttle('create', 15);
  const body = await readJson(req);
  const owner = admin ? 'admin' : 'public';
  const code = { ...await validContent(body, owner), name: validName(body.name ?? ''), shape: validShape(body.shape), color: validColor(body.color) };
  if (db.prepare('SELECT COUNT(*) AS n FROM codes').get().n >= maxCodes) fail(507, 'errFull');
  const token = newToken();
  let slug;
  do { slug = newSlug(); } while (findCode(slug));
  db.prepare('INSERT INTO codes(slug, token_hash, owner, target, page, name, shape, color, created, updated) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(slug, sha256(token), owner, code.target, code.page && JSON.stringify(code.page), code.name, code.shape, code.color, now(), now());
  return { ...await codeView(findCode(slug)), token };
}

async function updateCode(req) {
  const { slug, owner } = editableCode(req, true);
  throttle('update', 120);
  const body = await readJson(req);
  const content = body.target === undefined && body.page === undefined ? undefined : await validContent(body, owner);
  const schedule = body.schedule === undefined ? undefined : await withValidTargets(checkSchedule(body.schedule, body.zone), owner);
  // Read again: the code may have changed while the request was arriving.
  const old = findCode(slug) || fail(404, 'errEditLink');
  // A blocked code stays as evidence until the administrator has decided.
  if (old.blocked) fail(403, 'errCodeBlocked');
  if (body.paused !== undefined && typeof body.paused !== 'boolean') fail(400, 'errGeneric');
  const { target, page } = content ?? old;
  db.prepare('UPDATE codes SET target=?, page=?, schedule=?, zone=?, name=?, shape=?, color=?, paused=?, updated=? WHERE slug=?').run(
    target, page && JSON.stringify(page),
    JSON.stringify(schedule ?? old.schedule), schedule ? (schedule.length ? body.zone : '') : old.zone,
    body.name === undefined ? old.name : validName(body.name),
    body.shape === undefined ? old.shape : validShape(body.shape),
    body.color === undefined ? old.color : validColor(body.color),
    Number(body.paused ?? old.paused), now(), slug);
  return codeView(findCode(slug));
}

function listCodes(url) {
  const filters = { all: '1=1', own: "owner='admin'", reported: 'reports>0', blocked: 'blocked=1' };
  const where = filters[url.searchParams.get('filter')] || filters.all;
  const search = `%${(url.searchParams.get('q') || '').slice(0, 100).replace(/[\\%_]/g, '\\$&')}%`;
  const rows = db.prepare(`SELECT * FROM codes WHERE ${where} AND (slug LIKE :q ESCAPE '\\' OR name LIKE :q ESCAPE '\\' OR target LIKE :q ESCAPE '\\' OR schedule LIKE :q ESCAPE '\\' OR page LIKE :q ESCAPE '\\') ORDER BY reports>0 DESC, created DESC LIMIT 200`).all({ q: search }).map(parsed);
  const { total, reported } = db.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(reports>0), 0) AS reported FROM codes').get();
  return {
    total, reported, limit: maxCodes, publicCreate,
    codes: rows.map((code) => ({ slug: code.slug, name: code.name, target: code.target, page: code.page, schedule: code.schedule, scans: code.scans, created: code.created, reports: code.reports, blocked: Boolean(code.blocked), paused: Boolean(code.paused), own: code.owner === 'admin' })),
    hosts: db.prepare('SELECT host FROM blocked_hosts ORDER BY host').all().map((row) => row.host),
  };
}

async function moderate(req, slug) {
  requireAdmin(req, true);
  if (!findCode(slug)) fail(404, 'errGeneric');
  const { action } = await readJson(req);
  if (action === 'block') db.prepare('UPDATE codes SET blocked=1 WHERE slug=?').run(slug);
  else if (action === 'unblock') db.prepare('UPDATE codes SET blocked=0, reports=0 WHERE slug=?').run(slug);
  else if (action === 'dismiss') db.prepare('UPDATE codes SET reports=0 WHERE slug=?').run(slug);
  else if (action === 'delete') db.prepare('DELETE FROM codes WHERE slug=?').run(slug);
  else fail(400, 'errGeneric');
  return { ok: true };
}

async function changeHosts(req) {
  requireAdmin(req, true);
  const { host, blocked } = await readJson(req);
  if (!blocked) {
    db.prepare('DELETE FROM blocked_hosts WHERE host=?').run(normalizeHost(String(host)));
    return { ok: true };
  }
  const result = checkTarget(host, ORIGIN.hostname);
  if (result.error) fail(400, result.error);
  db.prepare('INSERT OR IGNORE INTO blocked_hosts VALUES(?,?)').run(result.host, now());
  return { ok: true };
}

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  switch (route) {
    case 'GET /api/session': {
      const session = getSession(req);
      return { admin: Boolean(session), csrf: session?.csrf, publicCreate, notice: publicNotice };
    }
    case 'POST /api/login': return login(req, res);
    case 'POST /api/logout': {
      const session = requireAdmin(req, true);
      for (const [key, value] of sessions) if (value === session) sessions.delete(key);
      setSessionCookie(res, '', 0);
      return { ok: true };
    }
    case 'POST /api/codes': return createCode(req);
    case 'GET /api/code': return codeView(editableCode(req, false));
    case 'PATCH /api/code': return updateCode(req);
    case 'DELETE /api/code': {
      const code = editableCode(req, true);
      if (code.blocked) fail(403, 'errCodeBlocked');
      db.prepare('DELETE FROM codes WHERE slug=?').run(code.slug);
      return { ok: true };
    }
    case 'GET /api/check': {
      const code = editableCode(req, false);
      if (!linkState) return {};
      throttle('check', 30);
      const targets = [...new Set(destinations(code))];
      const states = await Promise.all(targets.map(async (target) => [target, await linkState(target)]));
      return Object.fromEntries(states.filter(([, state]) => state !== 'ok'));
    }
    case 'POST /api/report': {
      sameOrigin(req);
      throttle('report', 20);
      const { slug } = await readJson(req);
      if (typeof slug === 'string' && findCode(slug)) db.prepare('UPDATE codes SET reports=reports+1 WHERE slug=?').run(slug);
      return { ok: true };
    }
    case 'GET /api/admin/codes': requireAdmin(req); return listCodes(url);
    case 'POST /api/admin/hosts': return changeHosts(req);
  }
  const moderated = /^POST \/api\/admin\/code\/(\w+)$/.exec(route);
  return moderated ? moderate(req, moderated[1]) : fail(404, 'errGeneric');
}

// --- server -----------------------------------------------------------------

function secure(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
}

async function handle(req, res) {
  if (!req.url.startsWith('/') || req.url.startsWith('//')) fail(400, 'errGeneric');
  const url = new URL(req.url, ORIGIN);
  const route = url.pathname;
  const get = req.method === 'GET' || req.method === 'HEAD';
  if (get && route === '/health') return res.end('ok');
  if (req.headers.host !== ORIGIN.host) fail(404, 'errGeneric');

  if (route.startsWith('/api/')) {
    const body = await api(req, res, url);
    res.writeHead(req.method === 'POST' && route === '/api/codes' ? 201 : 200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify(body));
  }
  if (!get) fail(405, 'errGeneric');

  const file = staticFiles.get(route);
  if (file) {
    res.setHeader('Cache-Control', file.name.startsWith('fonts/') ? 'public, max-age=604800' : 'no-cache');
    res.writeHead(200, { 'Content-Type': file.type });
    return createReadStream(path.join(root, 'public', file.name)).on('error', () => res.destroy()).pipe(res);
  }
  if (legalPages.has(route)) {
    const { label, content } = legalPages.get(route);
    return render(res, 200, req, { title: label, content: `<div class="legal">${content}</div>` });
  }
  if (route === '/') {
    if (publicCreate || getSession(req)) return page(res, req, 'studio', 'studioTitle');
    res.writeHead(302, { Location: '/admin' });
    return res.end();
  }
  if (route === '/edit') return page(res, req, 'edit', 'editTitle');
  if (route === '/admin') return page(res, req, 'admin', 'adminTitle');
  // Some scanners change the case of the address.
  const [, slug, suffix] = /^\/(\w+)(\.vcf)?$/.exec(route.toLowerCase()) || [];
  return follow(req, res, slug && findCode(slug), Boolean(suffix));
}

const server = http.createServer(async (req, res) => {
  secure(res);
  try {
    await handle(req, res);
  } catch (e) {
    if (res.headersSent || res.destroyed) return res.destroy();
    if (!(e instanceof HttpError)) console.error('Request failed:', e.code || e.name);
    res.writeHead(e instanceof HttpError ? e.status : 500, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: e instanceof HttpError ? e.key : 'errGeneric' }));
  }
});
server.requestTimeout = 30000;
server.headersTimeout = 15000;
server.keepAliveTimeout = 5000;
server.maxHeadersCount = 60;
server.maxConnections = 128;
server.listen(intEnv('PORT', 8788, 1, 65535), env.HOST || '127.0.0.1', () => console.log('Celex QR Studio started. Public creation:', publicCreate ? 'enabled' : 'disabled'));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.close(); server.closeAllConnections(); db.close(); process.exit(0); });
