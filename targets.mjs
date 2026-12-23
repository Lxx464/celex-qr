// Checks where a code may point. Only ordinary public web addresses are accepted.
const LOCAL_SUFFIXES = ['.local', '.localhost', '.internal', '.lan', '.home', '.home.arpa', '.test', '.invalid', '.onion'];

export const normalizeHost = (host) => host.toLowerCase().replace(/\.$/, '');

/** Returns {url, host} or {error} with a message key from public/i18n.mjs. */
export function checkTarget(raw, ownHost) {
  if (typeof raw !== 'string') return { error: 'errTarget' };
  let value = raw.trim();
  if (!value || value.length > 2048 || /[\x00-\x20\x7f]/.test(value)) return { error: 'errTarget' };
  if (!/^https?:\/\//i.test(value)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) return { error: 'errScheme' };
    value = 'https://' + value;
  }
  let url;
  try { url = new URL(value); } catch { return { error: 'errTarget' }; }
  if (url.username || url.password) return { error: 'errCredentials' };
  const host = normalizeHost(url.hostname);
  // URL already normalizes notations such as 0x7f.1 to dotted IPv4.
  const isAddress = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[');
  if (isAddress || !host.includes('.') || LOCAL_SUFFIXES.some((s) => host.endsWith(s))) return { error: 'errPrivate' };
  if (host === normalizeHost(ownHost)) return { error: 'errOwn' };
  if (url.href.length > 2048) return { error: 'errTarget' };
  return { url: url.href, host };
}

/** example.com also covers shop.example.com. */
export function coveringHosts(host) {
  const parts = normalizeHost(host).split('.');
  return parts.slice(0, -1).map((_, i) => parts.slice(i).join('.'));
}
