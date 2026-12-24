import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPage, checkSchedule, vCard } from '../content.mjs';
import { activeRule, localTime } from '../public/schedule.mjs';

const BERLIN = 'Europe/Berlin';
const at = (time) => new Date(time);
const refused = (run, key) => assert.throws(run, (error) => error.key === key, key);
const lunch = { days: [1, 2, 3, 4, 5], from: '11:00', until: '14:30', target: 'a' };

test('weekly rules follow the clock of their time zone, in summer and in winter', () => {
  const active = (time, rules = [lunch], zone = BERLIN) => activeRule(rules, zone, at(time));
  assert.equal(active('2027-01-04T09:59:00Z'), -1); // Monday 10:59 in Berlin
  assert.equal(active('2027-01-04T10:00:00Z'), 0);
  assert.equal(active('2027-01-04T13:29:59Z'), 0);
  assert.equal(active('2027-01-04T13:30:00Z'), -1);
  assert.equal(active('2027-07-05T09:00:00Z'), 0); // Monday 11:00 summer time
  assert.equal(active('2027-01-09T11:00:00Z'), -1); // Saturday
  assert.equal(active('2027-01-04T10:00:00Z', [lunch], 'America/New_York'), -1);
  assert.equal(active('2027-01-04T10:00:00Z', []), -1);
});

test('rules past midnight belong to the evening they start in', () => {
  const night = [{ days: [5], from: '22:00', until: '02:00', target: 'a' }];
  assert.equal(activeRule(night, 'UTC', at('2027-01-08T21:59:00Z')), -1);
  assert.equal(activeRule(night, 'UTC', at('2027-01-08T23:00:00Z')), 0); // Friday
  assert.equal(activeRule(night, 'UTC', at('2027-01-09T01:59:00Z')), 0); // Saturday morning
  assert.equal(activeRule(night, 'UTC', at('2027-01-08T01:00:00Z')), -1); // Friday morning
  assert.equal(activeRule([{ ...night[0], days: [7] }], 'UTC', at('2027-01-11T01:00:00Z')), 0); // from Sunday into Monday
  const wholeDay = [{ days: [5], from: '00:00', until: '00:00', target: 'a' }];
  assert.equal(activeRule(wholeDay, 'UTC', at('2027-01-08T12:00:00Z')), 0);
  assert.equal(activeRule(wholeDay, 'UTC', at('2027-01-09T00:00:00Z')), -1);
});

test('dated rules win over the ordinary week and may be open on one side', () => {
  const rules = checkSchedule([lunch, { from: '2027-07-12T20:00', until: '', target: 'photos' }], BERLIN);
  assert.equal(rules[0].target, 'photos');
  assert.equal(activeRule(rules, BERLIN, at('2027-07-12T10:00:00Z')), 1);
  assert.equal(activeRule(rules, BERLIN, at('2027-07-12T17:59:00Z')), -1);
  assert.equal(activeRule(rules, BERLIN, at('2027-07-12T18:00:00Z')), 0);
  assert.equal(activeRule(rules, BERLIN, at('2027-07-13T10:00:00Z')), 0);
  assert.equal(activeRule([{ from: '', until: '2027-07-12T20:00', target: 'a' }], BERLIN, at('2020-01-01T00:00:00Z')), 0);
  assert.deepEqual(localTime(BERLIN, at('2027-12-31T23:05:00Z')), { day: 6, time: '00:05', stamp: '2028-01-01T00:05' });
});

test('schedules with impossible times are rejected', () => {
  const check = (rule, zone = BERLIN) => checkSchedule([rule], zone);
  for (const days of [[], [0], [8], [1, 1], ['1'], 'Mon']) refused(() => check({ ...lunch, days }), 'errDays');
  for (const from of ['24:00', '9:00', '', undefined, '10:60']) refused(() => check({ ...lunch, from }), 'errTimes');
  for (const [from, until] of [['', ''], ['2027-02-31T10:00', ''], ['2027-01-02T10:00', '2027-01-01T10:00'], ['2027-01-01', ''], [undefined, '2027-01-01T10:00']]) refused(() => check({ from, until }), 'errDates');
  for (const zone of ['', 'Moon/Base', null, 'x'.repeat(100)]) refused(() => check(lunch, zone), 'errGeneric');
  refused(() => checkSchedule(Array(11).fill(lunch), BERLIN), 'errTooManyRules');
  refused(() => checkSchedule([null], BERLIN), 'errGeneric');
  assert.deepEqual(checkSchedule([], ''), []);
});

test('pages keep only what they need', () => {
  const empty = { title: ' Café ', links: [], wifi: { name: '', password: '' }, contact: { name: '', phone: '' }, extra: 1 };
  assert.deepEqual(checkPage(empty), { title: 'Café', text: '', links: [], wifi: null, contact: null });
  assert.equal(checkPage({ title: 'A', text: 'one\r\ntwo' }).text, 'one\ntwo');
  for (const [values, key] of [
    [{ title: '' }, 'errPageTitle'], [{ title: 'x'.repeat(81) }, 'errPageTitle'], [{ title: 'safe\u202egpj.exe' }, 'errPageTitle'], [{ text: 'x'.repeat(601) }, 'errText'],
    [{ links: Array(11).fill({ target: 'a' }) }, 'errTooManyLinks'], [{ links: ['a'] }, 'errGeneric'],
    [{ wifi: { password: 'only a password' } }, 'errWifi'], [{ wifi: { name: 'Gast', password: 'short' } }, 'errWifi'], [{ wifi: { name: 'ü'.repeat(17) } }, 'errWifi'],
    [{ contact: { phone: '0151 1234567' } }, 'errContactName'], [{ contact: { name: 'A', phone: 'call me' } }, 'errPhone'], [{ contact: { name: 'A', email: 'a@b' } }, 'errEmail'], [{ contact: { name: 'A', email: 'a@b.de?bcc=c@d.de' } }, 'errEmail'],
  ]) refused(() => checkPage({ title: 'A', ...values }), key);
});

test('contact files cannot be extended through their fields', () => {
  const file = vCard({ name: 'Mara von Berg', company: 'Berg; Söhne, GmbH', phone: '+49 151 1234567', email: 'mara@example.org', address: 'Hauptstr. 5\\1' });
  assert.equal(file, ['BEGIN:VCARD', 'VERSION:3.0', 'N:Berg;Mara von;;;', 'FN:Mara von Berg', 'ORG:Berg\\; Söhne\\, GmbH', 'TEL:+49 151 1234567', 'EMAIL:mara@example.org', 'ADR:;;Hauptstr. 5\\\\1;;;;', 'END:VCARD', ''].join('\r\n'));
  assert.match(vCard({ name: '', company: 'Berg', phone: '', email: '', address: '' }), /\r\nN:;;;;\r\nFN:Berg\r\nORG:Berg\r\nEND:VCARD\r\n$/);
});
