import assert from 'node:assert/strict';
import test from 'node:test';
import { checkTarget, coveringHosts } from '../targets.mjs';
import { messages, pickLanguage } from '../public/i18n.mjs';
import { isReadableColor } from '../public/qr.mjs';

const check = (value) => checkTarget(value, 'qr.example.com');

test('accepts ordinary web addresses and completes the scheme', () => {
  assert.equal(check('example.org').url, 'https://example.org/');
  assert.equal(check(' http://example.org/a?b=c#d ').url, 'http://example.org/a?b=c#d');
  assert.equal(check('example.org:8443/x').url, 'https://example.org:8443/x');
  assert.equal(check('müller.de').host, 'xn--mller-kva.de');
  assert.equal(check('celex.example.com').host, 'celex.example.com');
});

test('rejects everything that is not a public web address', () => {
  for (const [value, error] of [
    ['', 'errTarget'], [null, 'errTarget'], ['two words.de', 'errTarget'], ['https://', 'errTarget'], ['a.de/' + 'x'.repeat(2100), 'errTarget'],
    ['javascript:alert(1)', 'errScheme'], ['data:text/html,x', 'errScheme'], ['mailto:a@b.de', 'errScheme'], ['ftp://example.org', 'errScheme'],
    ['https://paypal.com@evil.example', 'errCredentials'],
    ['localhost:3000', 'errPrivate'], ['nas.local', 'errPrivate'], ['192.168.178.1', 'errPrivate'], ['https://0x7f.1/', 'errPrivate'], ['http://2130706433/', 'errPrivate'], ['http://[::1]/', 'errPrivate'], ['router', 'errPrivate'],
    ['https://qr.example.com/abc2345', 'errOwn'], ['https://QR.example.com./', 'errOwn'],
  ]) assert.equal(check(value).error, error, String(value));
});

test('a blocked domain covers its subdomains only', () => {
  assert.deepEqual(coveringHosts('a.b.example.org'), ['a.b.example.org', 'b.example.org', 'example.org']);
});

test('only colors with enough contrast are accepted', () => {
  assert.ok(isReadableColor('#101010') && isReadableColor('#1D4ED8'));
  assert.ok(!isReadableColor('#e1ff24') && !isReadableColor('#999999') && !isReadableColor('red') && !isReadableColor(null));
});

test('both languages offer the same texts', () => {
  assert.deepEqual(Object.keys(messages.de), Object.keys(messages.en));
  assert.equal(pickLanguage('en', 'de-DE'), 'en');
  assert.equal(pickLanguage(null, 'fr-FR,de;q=0.8'), 'de');
  assert.equal(pickLanguage('constructor', 'fr'), 'en');
});
