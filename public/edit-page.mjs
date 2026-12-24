// The form for a mini page: title, text, links, Wi-Fi and contact.
import { $, element, shortAddress, t } from './common.mjs';

const MAX_LINKS = 10;
const form = $('#page-form');
const field = (name) => form.elements[name];

function linkRow({ label = '', target = '' } = {}) {
  const input = (key, value, properties) => element('label', {}, t(key), element('input', { className: 'cx-field', value, ...properties }));
  const remove = element('button', { type: 'button', className: 'cx-btn', textContent: t('removeEntry') });
  const row = element('li', { className: 'link-row' },
    input('linkLabel', label, { maxLength: 60 }),
    input('linkTarget', shortAddress(target), { type: 'url', inputMode: 'url', autocapitalize: 'off', spellcheck: false, maxLength: 2048, placeholder: t('placeholder') }), remove);
  remove.addEventListener('click', () => { row.remove(); countLinks(); $('#add-link').focus(); });
  return row;
}
const rows = () => [...$('#page-links').children];
function countLinks() {
  $('#page-links').hidden = !rows().length;
  $('#add-link').hidden = rows().length >= MAX_LINKS;
}
$('#add-link').addEventListener('click', () => {
  const row = linkRow();
  $('#page-links').append(row);
  countLinks();
  row.querySelector('input').focus();
});

export function showPage(page) {
  field('title').value = page?.title ?? '';
  field('text').value = page?.text ?? '';
  $('#page-links').replaceChildren(...(page?.links ?? []).map(linkRow));
  countLinks();
  field('wifiName').value = page?.wifi?.name ?? '';
  field('wifiPassword').value = page?.wifi?.password ?? '';
  for (const key of ['name', 'company', 'phone', 'email', 'address']) field('contact' + key[0].toUpperCase() + key.slice(1)).value = page?.contact?.[key] ?? '';
  if (page?.wifi) $('#wifi-part').open = true;
  if (page?.contact) $('#contact-part').open = true;
}

export function readPage() {
  return {
    title: field('title').value, text: field('text').value,
    // A row left completely empty is not a link.
    links: rows().map((row) => { const [label, target] = row.querySelectorAll('input'); return { label: label.value, target: target.value }; }).filter(({ label, target }) => label.trim() || target.trim()),
    wifi: { name: field('wifiName').value, password: field('wifiPassword').value },
    contact: { name: field('contactName').value, company: field('contactCompany').value, phone: field('contactPhone').value, email: field('contactEmail').value, address: field('contactAddress').value },
  };
}
