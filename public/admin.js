import { $, api, chosenLanguage, confirmRemoval, element, number, t } from './common.mjs';

let headers = {};

function actionButton(label, className, action) {
  const button = element('button', { type: 'button', className, textContent: t(label) });
  button.addEventListener('click', async () => {
    button.disabled = true;
    try { await action(); } catch (error) { $('#error').textContent = error.message; }
    button.disabled = false;
  });
  return button;
}

function codeRow(code) {
  const moderate = (action) => async () => {
    await api('POST', `/api/admin/code/${code.slug}`, { headers, body: { action } });
    await load();
  };
  const facts = [code.slug, t('scanCount', { n: number(code.scans) })];
  if (code.reports) facts.push(t('reportCount', { n: number(code.reports) }));
  if (code.blocked) facts.push(t('blockedFilter'));
  else if (code.paused) facts.push(t('pausedState').split('.')[0]);
  const actions = element('div', { className: 'actions' });
  if (code.own) actions.append(element('a', { className: 'button', href: `/edit${chosenLanguage}#~${code.slug}`, textContent: t('edit') }));
  if (code.reports && !code.blocked) actions.append(actionButton('dismiss', '', moderate('dismiss')));
  if (!code.own || code.blocked) actions.append(actionButton(code.blocked ? 'unblock' : 'block', '', moderate(code.blocked ? 'unblock' : 'block')));
  actions.append(actionButton('remove', 'danger', async () => { if (await confirmRemoval()) await moderate('delete')(); }));
  return element('li', {}, element('div', { className: 'row-text' },
    element('strong', { textContent: code.name || new URL(code.target).host }), element('span', { textContent: code.target }),
    element('span', { className: code.reports ? 'facts reported' : 'facts', textContent: facts.join(' · ') })), actions);
}

async function load() {
  const form = new FormData($('#filters'));
  const result = await api('GET', '/api/admin/codes?' + new URLSearchParams(form));
  $('#error').textContent = '';
  $('#summary').textContent = `${t('countOf', { n: number(result.total), max: number(result.limit) })} · ${t(result.publicCreate ? 'publicOn' : 'publicOff')}`;
  $('#reported').textContent = t('reported') + (result.reported ? ` (${number(result.reported)})` : '');
  $('#codes').replaceChildren(...(result.codes.length ? result.codes.map(codeRow) : [element('li', { className: 'empty', textContent: t('noCodes') })]));
  const setHost = (host, blocked) => async () => { await api('POST', '/api/admin/hosts', { headers, body: { host, blocked } }); await load(); };
  $('#hosts').replaceChildren(...(result.hosts.length
    ? result.hosts.map((host) => element('li', {}, element('div', { className: 'row-text' }, element('strong', { textContent: host })), actionButton('unblock', '', setHost(host, false))))
    : [element('li', { className: 'empty', textContent: t('noHosts') })]));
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
