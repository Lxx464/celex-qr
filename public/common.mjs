import { messages } from './i18n.mjs';
import { SHAPES, isReadableColor, qrSvg } from './qr.mjs';

export const $ = (selector) => document.querySelector(selector);
export const language = document.documentElement.lang;
export const t = (key, values = {}) => (messages[language][key] ?? key).replace(/\{(\w+)\}/g, (_, name) => values[name]);
export const number = (value) => value.toLocaleString(language);
/** Links inside the app keep a language that was chosen by hand. */
export const chosenLanguage = new URLSearchParams(location.search).has('lang') ? `?lang=${language}` : '';

export function element(tag, properties = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  node.append(...children);
  return node;
}

/** Rejects with a readable message; `key` tells which one. */
export async function api(method, path, { body, headers = {} } = {}) {
  let response;
  try {
    response = await fetch(path, { method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  } catch { throw Object.assign(new Error(t('errOffline')), { key: 'errOffline' }); }
  const result = await response.json().catch(() => ({ error: 'errGeneric' }));
  if (!response.ok) throw Object.assign(new Error(t(result.error)), { key: result.error });
  return result;
}

const targetErrors = ['errTarget', 'errScheme', 'errCredentials', 'errPrivate', 'errOwn', 'errBlockedHost'];
/** Shows an error below the destination, or clears it with null. */
export function showError(error) {
  const atTarget = targetErrors.includes(error?.key);
  $('#error').textContent = error?.message ?? '';
  $('#target').setAttribute('aria-invalid', String(atTarget));
  if (atTarget) $('#target').focus();
}

/** Shorter to read. The server adds https:// again. */
export const shortAddress = (url) => url.replace(/^https:\/\//, '').replace(/^([^/]+)\/$/, '$1');

/** Long addresses get smaller type so that more of them stays visible. */
export function fitDestination() {
  const { length } = $('#target').value;
  $('#target').dataset.length = length > 44 ? 'long' : length > 22 ? 'medium' : 'short';
}

const COLORS = { black: '#101010', blue: '#1d4ed8', green: '#166534', red: '#b91c1c', violet: '#6d28d9' };
/** Shape and color controls. Calls `onChange` whenever a scannable choice was made. */
export function lookControls(container, look, onChange) {
  const change = (values) => { Object.assign(look, values); onChange(); };
  const choice = (group, value, checked, content, select) => {
    const input = element('input', { type: 'radio', name: group, value, checked });
    input.addEventListener('change', select);
    return element('label', {}, input, content);
  };
  const shapes = element('fieldset', { className: 'shapes' }, element('legend', { className: 'visually-hidden', textContent: t('shape') }),
    ...SHAPES.map((shape) => choice('shape', shape, look.shape === shape, element('span', { textContent: t(shape) }), () => change({ shape }))));

  const error = element('p', { className: 'error' });
  error.setAttribute('role', 'alert');
  const isPreset = Object.values(COLORS).includes(look.color);
  const pick = (color) => {
    const readable = isReadableColor(color);
    error.textContent = readable ? '' : t('errColor');
    if (readable) change({ color });
  };
  const swatch = (color, label) => {
    const dot = element('span', { className: 'swatch', title: label }, element('span', { className: 'visually-hidden', textContent: label }));
    dot.style.setProperty('--swatch', color);
    return dot;
  };
  const picker = element('input', { type: 'color', value: look.color, ariaLabel: t('ownColor') });
  const ownSwatch = element('span', { className: 'own', title: t('ownColor') });
  const markOwn = (chosen) => {
    ownSwatch.classList.toggle('chosen', chosen);
    ownSwatch.style.setProperty('--swatch', chosen ? picker.value : '');
  };
  markOwn(!isPreset);
  picker.addEventListener('input', () => {
    for (const radio of container.querySelectorAll('[name=color]')) radio.checked = false;
    markOwn(true);
    pick(picker.value);
  });
  const colors = element('fieldset', { className: 'colors' }, element('legend', { className: 'visually-hidden', textContent: t('color') }),
    ...Object.entries(COLORS).map(([name, color]) => choice('color', color, look.color === color, swatch(color, t(name)), () => { picker.value = color; markOwn(false); pick(color); })),
    element('label', {}, picker, ownSwatch));
  container.replaceChildren(shapes, colors, error);
}

export function showQr(container, text, look) {
  const svg = new DOMParser().parseFromString(qrSvg(text, look), 'image/svg+xml').documentElement;
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'QR-Code: ' + text);
  container.replaceChildren(document.importNode(svg, true));
}

export function enableCopyButtons() {
  for (const button of document.querySelectorAll('.copy')) {
    const input = button.parentElement.querySelector('input');
    input.addEventListener('focus', () => input.select());
    button.addEventListener('click', async () => {
      let label = 'copied';
      try { await navigator.clipboard.writeText(input.value); } catch { label = 'copyFailed'; input.focus(); }
      button.textContent = t(label);
      setTimeout(() => { button.textContent = t('copy'); }, 2000);
    });
  }
}

/** Resolves to true when deletion was confirmed. */
export function confirmRemoval() {
  const dialog = $('#confirm');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'remove'), { once: true }));
}

// Edit links of codes made here, so that closing the tab does not lose them.
const STORE = 'celex-qr-codes';
export function savedCodes() {
  try {
    const codes = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(codes) ? codes : [];
  } catch { return []; }
}
function store(codes) {
  try { localStorage.setItem(STORE, JSON.stringify(codes)); } catch { /* Private mode: the edit link itself still works. */ }
}
export const forgetCode = (token) => store(savedCodes().filter((code) => code.token !== token));
export function rememberCode({ token, name, target }) {
  const codes = savedCodes();
  const known = codes.find((code) => code.token === token);
  if (known) Object.assign(known, { name, target });
  else codes.unshift({ token, name, target });
  store(codes);
}

// The part after # holds the edit token and must survive a change of language.
for (const link of document.querySelectorAll('.languages a')) link.addEventListener('click', () => { link.hash = location.hash; });
