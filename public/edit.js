import { $, api, confirmRemoval, enableCopyButtons, forgetCode, language, lookControls, number, rememberCode, showFormError, showQr, t } from './common.mjs';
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

const values = () => ({ target: $('#target').value.trim(), name: $('#name').value.trim(), ...look });
const isChanged = () => Object.entries(values()).some(([name, value]) => value !== code[name]);
function changed() {
  $('#form .primary').disabled = !isChanged();
  $('#form-status').textContent = '';
}
const draw = () => showQr($('#qr'), code.link, look);

function show(result) {
  code = result;
  Object.assign(look, { shape: code.shape, color: code.color });
  $('#title').textContent = code.name || t('editTitle');
  $('#target').value = code.target;
  $('#name').value = code.name;
  $('#code-link').value = code.link;
  $('#notice-hint').hidden = !code.notice;
  $('#state').textContent = t(code.blocked ? 'blockedState' : code.paused ? 'pausedState' : 'activeState');
  $('#pause').textContent = t(code.paused ? 'resume' : 'pause');
  for (const id of ['scans', 'scans30', 'scans7']) $('#' + id).textContent = number(code[id]);
  $('#last-scan').textContent = code.lastScan ? new Date(code.lastScan).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' }) : t('never');
  lookControls($('#look'), look, () => { draw(); changed(); });
  draw();
  changed();
  if (!own) rememberCode({ ...code, token: key });
}

async function update(body) {
  show(await api('PATCH', '/api/code', { headers, body }));
}

function download(blob, extension) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${(code.name || code.slug).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || code.slug}.${extension}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
$('#svg').addEventListener('click', () => download(new Blob([qrSvg(code.link, look)], { type: 'image/svg+xml' }), 'svg'));
$('#png').addEventListener('click', () => {
  const canvas = document.createElement('canvas');
  drawQr(canvas, code.link, look, 1600);
  canvas.toBlob((blob) => download(blob, 'png'), 'image/png');
});

$('#form').addEventListener('input', changed);
$('#form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showFormError(null);
  $('#form .primary').disabled = true;
  $('#form-status').textContent = t('saving');
  try {
    await update(values());
    $('#form-status').textContent = t('saved');
  } catch (error) {
    changed();
    showFormError(error);
  }
});
$('#pause').addEventListener('click', async () => {
  try { await update({ paused: !code.paused }); } catch (error) { showFormError(error); }
});
$('#remove').addEventListener('click', async () => {
  if (!await confirmRemoval()) return;
  try {
    await api('DELETE', '/api/code', { headers });
    if (!own) forgetCode(key);
    showGone(t('removed'));
  } catch (error) { showFormError(error); }
});

enableCopyButtons();
// A pasted edit link differs only after the #, which does not reload the page by itself.
addEventListener('hashchange', () => location.reload());
if (parameters.has('new')) {
  parameters.delete('new');
  history.replaceState(null, '', `${location.pathname}${parameters.size ? '?' + parameters : ''}${location.hash}`);
  $('#keep').hidden = false;
  $('#edit-link-section').hidden = true;
}
if (own) {
  $('#edit-link-section').hidden = true;
  headers['X-CSRF-Token'] = (await api('GET', '/api/session').catch(() => ({}))).csrf ?? '';
}
for (const input of document.querySelectorAll('.edit-link')) input.value = `${location.origin}/edit#${key}`;
try {
  show(await api('GET', '/api/code', { headers }));
  $('#loading').hidden = true;
  $('#editor').hidden = false;
} catch (error) {
  if (error.key === 'errEditLink') forgetCode(key);
  showGone(error.message);
}
