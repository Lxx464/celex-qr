// Looks whether a destination still answers. Reads only the status, never the content.
// Visitors choose these addresses, so the check must not reach into the network the server stands in:
// every host is resolved here, its addresses must be public, and the connection goes to exactly that address.
import { lookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { BlockList, isIPv4 } from 'node:net';

const reserved = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) reserved.addSubnet(network, prefix);
/** IPv6 is left out: devices at home often have public IPv6 addresses that only the router protects. */
export const isPublicAddress = (address) => isIPv4(address) && !reserved.check(address);

const MAX_REDIRECTS = 5;
const MAX_PARALLEL = 8;
const MAX_WAITING = 100;
const BAD_CERTIFICATE = ['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID'];
const DROPPED = ['ECONNRESET', 'EPIPE', 'ECONNREFUSED'];
// Failures that say more about this server than about the destination.
const OWN_TROUBLE = ['EAI_AGAIN', 'ENETUNREACH', 'EMFILE', 'ENOMEM'];

function request(url, address, signal) {
  return new Promise((resolve, reject) => {
    const secure = url.protocol === 'https:';
    const options = {
      host: address, port: url.port || (secure ? 443 : 80), path: url.pathname + url.search, servername: url.hostname, agent: false, signal,
      headers: { Host: url.host, 'User-Agent': 'Celex-QR-Studio-link-check', Accept: '*/*' },
    };
    (secure ? https : http).get(options, (response) => {
      response.destroy();
      resolve(response);
    }).on('error', reject);
  });
}

/** Resolves to 'ok', 'missing', 'unreachable' or 'certificate'. When in doubt it says 'ok'. */
export function createLinkCheck({ resolve = async (host) => (await lookup(host, { family: 4, all: true })).map((entry) => entry.address), isAllowed = isPublicAddress, isAllowedPort = (port) => port === '', timeout = 8000 } = {}) {
  async function check(start) {
    const signal = AbortSignal.timeout(timeout);
    let url = new URL(start);
    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      if (!['http:', 'https:'].includes(url.protocol) || !isAllowedPort(url.port)) return 'ok';
      const addresses = await resolve(url.hostname);
      if (!addresses.length || !addresses.every(isAllowed)) return 'unreachable';
      const { statusCode, headers } = await request(url, addresses[0], signal);
      if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
        url = new URL(headers.location, url);
        continue;
      }
      if (statusCode === 404 || statusCode === 410) return 'missing';
      // 503 and the 4xx codes are common answers to programs, while people get the page.
      return statusCode >= 500 && statusCode !== 503 ? 'unreachable' : 'ok';
    }
    return 'ok';
  }

  const cache = new Map();
  const waiting = [];
  let running = 0;
  async function inTurn(work) {
    if (running >= MAX_PARALLEL) {
      if (waiting.length >= MAX_WAITING) return 'ok';
      await new Promise((next) => waiting.push(next));
    }
    running++;
    try { return await work(); } finally { running--; waiting.shift()?.(); }
  }

  return async (target) => {
    const known = cache.get(target);
    if (known && known.until > Date.now()) return known.state;
    const state = await inTurn(() => check(target).catch((error) => {
      // A single dropped connection is no reason to warn.
      if (!DROPPED.includes(error.code)) throw error;
      return check(target);
    })).catch((error) => {
      if (OWN_TROUBLE.includes(error.code)) return 'ok';
      return BAD_CERTIFICATE.includes(error.code) ? 'certificate' : error.code?.startsWith('UNABLE_TO_') || error.code?.includes('SIGNED_CERT') ? 'ok' : 'unreachable';
    });
    if (cache.size >= 1000) cache.clear();
    cache.set(target, { state, until: Date.now() + (state === 'ok' ? 600000 : 60000) });
    return state;
  };
}
