import { $, api, chosenLanguage, element, forgetCode, lookControls, rememberCode, savedCodes, showError, showQr, shortAddress, t } from './common.mjs';

const look = { shape: 'square', color: '#101010' };
const draw = () => showQr($('#qr'), location.origin, look);
lookControls($('#look'), look, draw);
draw();

function listSaved() {
  const codes = savedCodes();
  $('#saved').hidden = !codes.length;
  $('#saved-list').replaceChildren(...codes.map(({ token, name, target }) => {
    const address = shortAddress(target);
    const forget = element('button', { type: 'button', className: 'cx-btn', textContent: t('forget') });
    forget.addEventListener('click', () => { forgetCode(token); listSaved(); });
    return element('li', { className: 'cx-row' },
      element('a', { href: `/edit${chosenLanguage}#${token}` }, element('strong', { textContent: name || address }), ...(name ? [' ', element('span', { textContent: address })] : [])), forget);
  }));
}
listSaved();

const isPage = () => $('#kind input:checked').value === 'page';
function showKind() {
  $('#leads').textContent = t(isPage() ? 'leadsPageNew' : 'leadsNew');
  $('#target').hidden = isPage();
  $('#page-title').hidden = $('#page-promise').hidden = !isPage();
  $('#notice-hint').hidden = isPage();
  showError(null);
}
$('#kind').addEventListener('change', showKind);
showKind();

let session = {};
const ready = api('GET', '/api/session').then((result) => {
  session = result;
  $('#public-hint').hidden = session.admin || !session.notice;
}).catch(showError);

$('#create').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#create [data-kind=primary]');
  showError(null);
  button.disabled = true;
  button.textContent = t('creating');
  try {
    await ready;
    const code = await api('POST', '/api/codes', {
      body: { ...(isPage() ? { page: { title: $('#page-title').value } } : { target: $('#target').value }), ...look },
      headers: session.admin ? { 'X-CSRF-Token': session.csrf } : {},
    });
    if (!code.public) return location.assign(`/edit${chosenLanguage}#~${code.slug}`);
    rememberCode(code);
    location.assign(`/edit${chosenLanguage ? chosenLanguage + '&' : '?'}new=1#${code.token}`);
  } catch (error) { showError(error); }
  button.disabled = false;
  button.textContent = t('create');
});
