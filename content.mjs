// Checks what people enter besides the destination: names, schedules and mini pages.
// Addresses are only passed on here, the server checks each one like a normal destination.
import { fail } from './errors.mjs';
import { isZone } from './public/schedule.mjs';

export const MAX_RULES = 10;
export const MAX_LINKS = 10;

/** Trimmed text without control characters and without marks that reverse the reading direction. */
export function plainText(raw, max, key, { lines = false, required = false } = {}) {
  if (typeof raw !== 'string') fail(400, key);
  const text = raw.replace(/\r\n?/g, '\n').trim().normalize('NFC');
  const forbidden = lines ? /[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/ : /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/;
  if (text.length > max || forbidden.test(text) || (required && !text)) fail(400, key);
  return text;
}

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isTime = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
function isStamp(value) {
  if (typeof value !== 'string' || !/^20\d\d-\d\d-\d\dT([01]\d|2[0-3]):[0-5]\d$/.test(value)) return false;
  const date = new Date(value + 'Z');
  // Rejects days such as 31 February, which Date would move to March.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function rule(raw) {
  if (!isObject(raw)) fail(400, 'errGeneric');
  const { from, until, target } = raw;
  if (raw.days !== undefined) {
    if (!Array.isArray(raw.days)) fail(400, 'errDays');
    const days = [1, 2, 3, 4, 5, 6, 7].filter((day) => raw.days.includes(day));
    if (!days.length || days.length !== raw.days.length) fail(400, 'errDays');
    if (!isTime(from) || !isTime(until)) fail(400, 'errTimes');
    return { days, from, until, target };
  }
  if ((from !== '' && !isStamp(from)) || (until !== '' && !isStamp(until)) || (!from && !until) || (from && until && from >= until)) fail(400, 'errDates');
  return { from, until, target };
}

/** Dated rules come first, so that a holiday wins over the ordinary week. */
export function checkSchedule(raw, zone) {
  if (!Array.isArray(raw)) fail(400, 'errGeneric');
  if (raw.length > MAX_RULES) fail(400, 'errTooManyRules');
  if (raw.length && !isZone(zone)) fail(400, 'errGeneric');
  const rules = raw.map(rule);
  return [...rules.filter((r) => !r.days), ...rules.filter((r) => r.days)];
}

function wifi(raw) {
  const name = plainText(raw.name ?? '', 32, 'errWifi');
  const password = plainText(raw.password ?? '', 63, 'errWifi');
  if (!name && !password) return null;
  if (!name || Buffer.byteLength(name) > 32 || (password && password.length < 8)) fail(400, 'errWifi');
  return { name, password };
}

function contact(raw) {
  const result = {
    name: plainText(raw.name ?? '', 80, 'errText'), company: plainText(raw.company ?? '', 80, 'errText'),
    phone: plainText(raw.phone ?? '', 40, 'errPhone'), email: plainText(raw.email ?? '', 120, 'errEmail'),
    address: plainText(raw.address ?? '', 160, 'errText'),
  };
  if (result.phone && !/^\+?[\d ()/.-]{3,39}$/.test(result.phone)) fail(400, 'errPhone');
  if (result.email && !/^[\w.+-]+@[\p{L}\d-]+(\.[\p{L}\d-]+)+$/u.test(result.email)) fail(400, 'errEmail');
  if (!Object.values(result).some(Boolean)) return null;
  if (!result.name && !result.company) fail(400, 'errContactName');
  return result;
}

export function checkPage(raw) {
  if (!isObject(raw)) fail(400, 'errGeneric');
  const links = raw.links ?? [];
  if (!Array.isArray(links) || !links.every(isObject)) fail(400, 'errGeneric');
  if (links.length > MAX_LINKS) fail(400, 'errTooManyLinks');
  return {
    title: plainText(raw.title, 80, 'errPageTitle', { required: true }),
    text: plainText(raw.text ?? '', 600, 'errText', { lines: true }),
    links: links.map(({ label, target }) => ({ label: plainText(label ?? '', 60, 'errText'), target })),
    wifi: isObject(raw.wifi) ? wifi(raw.wifi) : null,
    contact: isObject(raw.contact) ? contact(raw.contact) : null,
  };
}

/** A contact file that phones offer to save. */
export function vCard({ name, company, phone, email, address }) {
  const escape = (value) => value.replace(/[\\,;]/g, '\\$&');
  const words = name.split(' ');
  const last = words.length > 1 ? words.pop() : '';
  return [
    'BEGIN:VCARD', 'VERSION:3.0', `N:${escape(last)};${escape(words.join(' '))};;;`, `FN:${escape(name || company)}`,
    company && `ORG:${escape(company)}`, phone && `TEL:${phone}`, email && `EMAIL:${email}`, address && `ADR:;;${escape(address)};;;;`,
    'END:VCARD', '',
  ].filter((line, i, all) => line || i === all.length - 1).join('\r\n');
}
