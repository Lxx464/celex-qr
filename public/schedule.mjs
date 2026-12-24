// Decides which destination counts right now. Used by the server and, for its checks, by the tests.
// Weekly rule:  { days: [1..7, Monday first], from: '11:00', until: '14:30', target }
// Dated rule:   { from: '2027-07-12T20:00' or '', until: likewise, target }
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function isZone(zone) {
  if (typeof zone !== 'string' || zone.length > 64) return false;
  try { return Boolean(new Intl.DateTimeFormat('en', { timeZone: zone })); } catch { return false; }
}

/** What a clock on the wall shows in that time zone. */
export function localTime(zone, date) {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  const { weekday, year, month, day, hour, minute } = Object.fromEntries(format.formatToParts(date).map((part) => [part.type, part.value]));
  const time = `${hour}:${minute}`;
  return { day: DAYS.indexOf(weekday) + 1, time, stamp: `${year}-${month}-${day}T${time}` };
}

function applies({ days, from, until }, { day, time, stamp }) {
  if (!days) return (!from || stamp >= from) && (!until || stamp < until);
  if (from < until) return days.includes(day) && time >= from && time < until;
  // Past midnight: the evening belongs to the chosen day, the early morning to the day after it.
  const dayBefore = day === 1 ? 7 : day - 1;
  return (days.includes(day) && time >= from) || (days.includes(dayBefore) && time < until);
}

/** Index of the first rule that applies, or -1. */
export function activeRule(rules, zone, date = new Date()) {
  if (!rules.length) return -1;
  const local = localTime(zone, date);
  return rules.findIndex((rule) => applies(rule, local));
}
