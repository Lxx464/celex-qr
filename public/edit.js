import { $, api, confirmRemoval, element, enableCopyButtons, forgetCode, language, lookControls, number, rememberCode, showError, showQr, shortAddress, t } from './common.mjs';
import { readPage, showPage } from './edit-page.mjs';
import { createSchedule } from './edit-schedule.mjs';
import { drawQr, qrSvg } from './qr.mjs';

// "#token" comes from an edit link, "#~slug" from the administration.
const key = location.hash.slice(1);
const own = key.startsWith('~');
const headers = own ? { 'X-Code': key.slice(1) } : { Authorization: `Bearer ${key}` };
const parameters = new URLSearchParams(location.search);
const look = {};
let code;

function showGone(message) {
  $('#loading').hidden = true;
  $('#editor').hidden = true;
  $('#gone').hidden = false;
  $('#gone-text').textContent = message;
}

const draw = () => showQr($('#qr'), code.link, look);
/** The button belongs to the destination alone. Name and appearance save themselves. */
function destinationChanged() {
  $('#form [data-kind=primary]').hidden = !code.page && $('#target').value.trim() === shortAddress(code.target);
  $('#saved-note').textContent = '';
}

function show(result) {
  code = result;
  $('#name').value = code.name;
  $('#code-link').value = code.link;
  $('#notice-hint').hidden = !code.notice || Boolean(code.page);
  $('#view-page').href = `${code.link}?lang=${language}`;
  $('#view-page').hidden = !code.page;
  $('#replaces-page').hidden = !code.page;
  showSchedule(code);
  $('#state').textContent = code.blocked ? t('blockedState') : code.paused ? t('pausedState') : '';
  $('#pause').textContent = t(code.paused ? 'resume' : 'pause');
  $('#scans').textContent = !code.lastScan ? t('never') : t(code.scans === 1 ? 'scanOnce' : 'scanSummary', {
    total: number(code.scans), month: number(code.scans30), last: new Date(code.lastScan).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }),
  });
  if (!own) rememberCode({ ...code, token: key });
}
function showKind(kind) {
  document.querySelector(`#kind [value=${kind}]`).checked = true;
  $('#form').hidden = kind === 'page';
  $('#page-form').hidden = kind !== 'page';
  $('#leads').textContent = t(kind === 'page' ? 'leadsPage' : 'leads');
}
function showDestination() {
  $('#target').value = shortAddress(code.target);
  showKind(code.page ? 'page' : 'address');
  destinationChanged();
}

async function update(body, onError = showError) {
  onError(null);
  try {
    show(await api('PATCH', '/api/code', { headers, body }));
    return true;
  } catch (error) {
    onError(error);
    return false;
  }
}

/** Asks the server whether all destinations still answer. Never stands in the way of editing. */
async function checkDestinations() {
  const states = await api('GET', '/api/check', { headers }).catch(() => ({}));
  const key = { missing: 'deadMissing', unreachable: 'deadUnreachable', certificate: 'deadCertificate' };
  $('#dead').replaceChildren(...Object.entries(states).map(([url, state]) => {
    const [before, after] = t(key[state], { url: '\n' }).split('\n');
    const item = element('li', { className: 'cx-notice' }, before, element('a', { href: url, target: '_blank', rel: 'noopener noreferrer', textContent: shortAddress(url) }), after);
    item.dataset.status = 'warning';
    return item;
  }));
}
const showSchedule = createSchedule(async (schedule, zone) => {
  let problem = '';
  if (await update({ schedule, zone }, (error) => { problem = error?.message ?? ''; })) checkDestinations();
  return problem;
});

function download(blob, extension, suffix = '') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${((code.name || code.slug) + suffix).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || code.slug}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
$('#svg').addEventListener('click', () => download(new Blob([qrSvg(code.link, look)], { type: 'image/svg+xml' }), 'svg'));
$('#png').addEventListener('click', () => {
  const canvas = document.createElement('canvas');
  drawQr(canvas, code.link, look, 1600);
  canvas.toBlob((blob) => download(blob, 'png'), 'image/png');
});

$('#templates').addEventListener('click', async () => {
  try {
    const { openPrint } = await import('./edit-print.mjs');
    openPrint(() => ({ link: code.link, ...look }), (blob, template) => download(blob, 'pdf', ' ' + template));
  } catch { showError(new Error(t('errOffline'))); }
});

$('#kind').addEventListener('change', (event) => showKind(event.target.value));
$('#page-form').addEventListener('input', () => { $('#page-note').textContent = ''; });
$('#page-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#page-note').textContent = '';
  if (!await update({ page: readPage() }, (error) => { $('#page-error').textContent = error?.message ?? ''; })) return;
  showPage(code.page);
  showDestination();
  $('#page-note').textContent = t('savedPage');
  checkDestinations();
});
$('#target').addEventListener('input', destinationChanged);
$('#form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#saved-note').dataset.status = '';
  $('#saved-note').textContent = t('saving');
  const saved = await update({ target: $('#target').value });
  if (saved) {
    showDestination();
    showPage(null);
    checkDestinations();
  }
  $('#saved-note').dataset.status = 'success';
  $('#saved-note').textContent = saved ? t('saved') : '';
});
$('#name').addEventListener('change', () => update({ name: $('#name').value }));
let lookTimer;
function lookChanged() {
  draw();
  clearTimeout(lookTimer);
  lookTimer = setTimeout(() => update({ ...look }), 400);
}
$('#pause').addEventListener('click', () => update({ paused: !code.paused }));
$('#remove').addEventListener('click', async () => {
  if (!await confirmRemoval()) return;
  try {
    await api('DELETE', '/api/code', { headers });
    if (!own) forgetCode(key);
    showGone(t('removed'));
  } catch (error) { showError(error); }
});

enableCopyButtons();
// A pasted edit link differs only after the #, which does not reload the page by itself.
addEventListener('hashchange', () => location.reload());
if (parameters.has('new')) {
  parameters.delete('new');
  history.replaceState(null, '', `${location.pathname}${parameters.size ? '?' + parameters : ''}${location.hash}`);
  $('#keep').hidden = false;
  $('#edit-link-row').hidden = true;
}
if (own) {
  $('#edit-link-row').hidden = true;
  headers['X-CSRF-Token'] = (await api('GET', '/api/session').catch(() => ({}))).csrf ?? '';
}
for (const input of document.querySelectorAll('.edit-link')) input.value = `${location.origin}/edit#${key}`;
try {
  show(await api('GET', '/api/code', { headers }));
  Object.assign(look, { shape: code.shape, color: code.color });
  lookControls($('#look'), look, lookChanged);
  draw();
  // The form for a page is long. The link must not end up below it.
  if (code.page) $('#form').before($('#keep'));
  showPage(code.page);
  showDestination();
  $('#loading').hidden = true;
  $('#editor').hidden = false;
  checkDestinations();
} catch (error) {
  if (error.key === 'errEditLink') forgetCode(key);
  showGone(error.message);
}
