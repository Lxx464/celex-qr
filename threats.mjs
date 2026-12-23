// Asks a malware-blocking DNS resolver whether a domain is known for phishing or malware.
// Cloudflare's 1.1.1.2 answers 0.0.0.0 for such domains. Only the domain name is sent.
import { Resolver } from 'node:dns/promises';

const HOUR = 3600000;

/** `server` is an IP address with an optional port, or "off". Without an answer a domain counts as harmless. */
export function createThreatCheck(server) {
  if (server === 'off') return async () => false;
  const resolver = new Resolver({ timeout: 1500, tries: 1 });
  resolver.setServers([server]);
  const cache = new Map();
  return async (host) => {
    const known = cache.get(host);
    if (known && known.until > Date.now()) return known.flagged;
    let flagged = false;
    let lifetime = HOUR;
    try {
      flagged = (await resolver.resolve4(host)).includes('0.0.0.0');
    } catch (e) {
      if (!['ENOTFOUND', 'ENODATA'].includes(e.code)) lifetime = 60000;
    }
    if (cache.size >= 10000) cache.clear();
    cache.set(host, { flagged, until: Date.now() + lifetime });
    return flagged;
  };
}
