import { $, api, chosenLanguage, confirmRemoval, element, number, shortAddress, t } from './common.mjs';

let headers = {};

function actionButton(label, action, kind = '') {
  const button = element('button', { type: 'button', className: 'cx-btn', textContent: t(label) });
  button.dataset.kind = kind;
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await action(); } catch (error) { $('#error').textContent = error.message; }
    button.disabled = false;
  });
  return button;
}

function numberCell(label, value, status = '') {
  const cell = element('td', { className: 'number cx-value', textContent: number(value) });
  cell.dataset.status = status;
  cell.dataset.label = t(label);
  return cell;
}

function codeRow(code) {
  const moderate = (action) => async () => {
    await api('POST', `/api/admin/code/${code.slug}`, { headers, body: { action } });
    await load();
  };
  const actions = element('div');
  if (code.own) actions.append(element('a', { className: 'cx-btn', href: `/edit${chosenLanguage}#~${code.slug}`, textContent: t('edit') }));
  if (code.reports && !code.blocked) actions.append(actionButton('dismiss', moderate('dismiss')));
  if (!code.own || code.blocked) actions.append(actionButton(code.blocked ? 'unblock' : 'block', moderate(code.blocked ? 'unblock' : 'block')));
  actions.append(actionButton('removeShort', async () => { if (await confirmRemoval()) await moderate('delete')(); }, 'danger'));
  // Everything the code can show, so that a reported code can be judged without scanning it at the right time.
  const { page } = code;
  const contents = [
    ...(page ? [page.text, ...page.links.map((link) => `${link.label} ${shortAddress(link.target)}`), page.wifi && `${t('wifi')}: ${page.wifi.name}`, page.contact && Object.values(page.contact).filter(Boolean).join(', ')] : []),
    ...code.schedule.map((rule) => `${t('otherTime')}: ${shortAddress(rule.target)}`),
  ].filter(Boolean);
  const about = [code.slug, code.name, code.blocked ? t('blockedFilter') : code.paused ? t('pausedShort') : ''].filter(Boolean).join(' · ');
  return element('tr', {},
    element('td', {}, element('strong', { textContent: page ? `${t('kindPage')}: ${page.title}` : shortAddress(code.target) }), element('span', { className: 'cx-muted', textContent: about }),
      ...contents.map((text) => element('span', { className: 'cx-muted contents', textContent: text }))),
    numberCell('scans', code.scans),
    numberCell('reports', code.reports, code.reports ? 'error' : ''), element('td', { className: 'row-actions' }, actions));
}

async function load() {
  const result = await api('GET', '/api/admin/codes?' + new URLSearchParams(new FormData($('#filters'))));
  $('#error').textContent = '';
  $('#summary').textContent = t(result.total === 1 ? 'countOne' : 'countOf', { n: number(result.total) });
  $('#reported').textContent = t('reported') + (result.reported ? ` (${number(result.reported)})` : '');
  $('#codes').replaceChildren(...(result.codes.length ? result.codes.map(codeRow) : [element('tr', {}, element('td', { colSpan: 4 }, element('div', { className: 'cx-empty', textContent: t('noCodes') })))]));
  const setHost = (host, blocked) => async () => { await api('POST', '/api/admin/hosts', { headers, body: { host, blocked } }); await load(); };
  $('#hosts').replaceChildren(...result.hosts.map((host) => element('li', { className: 'cx-row' }, element('strong', { textContent: host }), actionButton('unblock', setHost(host, false)))));
}

async function start() {
  const session = await api('GET', '/api/session');
  headers = { 'X-CSRF-Token': session.csrf };
  $('#login').hidden = session.admin;
  $('#dashboard').hidden = !session.admin;
  if (session.admin) await load();
  else $('#password').focus();
}

$('#login').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('#login-error').textContent = '';
  try {
    await api('POST', '/api/login', { body: { password: $('#password').value } });
    $('#password').value = '';
    await start();
  } catch (error) { $('#login-error').textContent = error.message; }
});
$('#logout').addEventListener('click', async () => {
  await api('POST', '/api/logout', { headers }).catch(() => {});
  location.reload();
});
let timer;
const reload = () => load().catch((error) => { $('#error').textContent = error.message; });
$('#filters').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(reload, 200); });
$('#filters').addEventListener('submit', (event) => event.preventDefault());
$('#host-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = event.target.elements.host;
  $('#host-error').textContent = '';
  try {
    await api('POST', '/api/admin/hosts', { headers, body: { host: input.value, blocked: true } });
    input.value = '';
    await load();
  } catch (error) { $('#host-error').textContent = error.message; }
});
start().catch((error) => { $('#login').hidden = false; $('#login-error').textContent = error.message; });
