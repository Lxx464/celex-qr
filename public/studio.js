import { $, api, chosenLanguage, element, forgetCode, lookControls, rememberCode, savedCodes, showFormError, showQr, t } from './common.mjs';

const look = { shape: 'square', color: '#101010' };
const draw = () => showQr($('#qr'), location.origin, look);
lookControls($('#look'), look, draw);
draw();

function listSaved() {
  const codes = savedCodes();
  $('#saved').hidden = !codes.length;
  $('#saved-list').replaceChildren(...codes.map(({ token, name, target }) => {
    const forget = element('button', { type: 'button', className: 'quiet', textContent: t('forget') });
    forget.addEventListener('click', () => { forgetCode(token); listSaved(); });
    return element('li', {},
      element('div', { className: 'row-text' }, element('strong', { textContent: name || new URL(target).host }), element('span', { textContent: target })),
      element('div', { className: 'actions' }, element('a', { className: 'button', href: `/edit${chosenLanguage}#${token}`, textContent: t('edit') }), forget));
  }));
}
listSaved();

let session = {};
const ready = api('GET', '/api/session').then((result) => {
  session = result;
  $('#public-hint').hidden = session.admin || !session.notice;
}).catch(showFormError);

$('#create').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#create .primary');
  showFormError(null);
  button.disabled = true;
  button.textContent = t('creating');
  try {
    await ready;
    const code = await api('POST', '/api/codes', {
      body: { target: $('#target').value, name: $('#name').value, ...look },
      headers: session.admin ? { 'X-CSRF-Token': session.csrf } : {},
    });
    if (!code.public) return location.assign(`/edit${chosenLanguage}#~${code.slug}`);
    rememberCode(code);
    location.assign(`/edit${chosenLanguage ? chosenLanguage + '&' : '?'}new=1#${code.token}`);
  } catch (error) { showFormError(error); }
  button.disabled = false;
  button.textContent = t('create');
});
