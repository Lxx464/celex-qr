// Other destinations by time: the list of rules and the form for one of them.
import { $, element, language, shortAddress, t } from './common.mjs';

const form = $('#rule-form');
const field = (name) => form.elements[name];
const MAX_RULES = 10;

// 1 January 2024 was a Monday.
const dayName = (day, style) => new Date(Date.UTC(2024, 0, day)).toLocaleDateString(language, { weekday: style, timeZone: 'UTC' });
$('#days').append(...[1, 2, 3, 4, 5, 6, 7].map((day) => element('label', {},
  element('input', { type: 'checkbox', name: 'day', value: String(day), ariaLabel: dayName(day, 'long') }), element('span', { ariaHidden: 'true', textContent: dayName(day, 'short') }))));

/** Three or more days in a row become a range, such as Mon–Fri. */
function dayList(days) {
  if (days.length === 7) return t('everyDay');
  const groups = [];
  for (const day of days) {
    if (groups.length && groups.at(-1).at(-1) === day - 1) groups.at(-1).push(day);
    else groups.push([day]);
  }
  return groups.flatMap((group) => (group.length > 2 ? [`${dayName(group[0], 'short')}–${dayName(group.at(-1), 'short')}`] : group.map((day) => dayName(day, 'short')))).join(', ');
}
// The stored time is already local, so it is shown without another conversion.
const moment = (stamp) => new Date(stamp + 'Z').toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
function describe({ days, from, until }) {
  if (days) return `${dayList(days)}, ${from === until ? t('allDay') : `${from}–${until}`}`;
  if (from && until) return `${moment(from)} – ${moment(until)}`;
  return from ? t('since', { from: moment(from) }) : t('before', { until: moment(until) });
}

/** `save(rules, zone)` resolves to an error message or an empty string. */
export function createSchedule(save) {
  let code;
  let editing = -1;
  const zone = () => code.zone || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

  function showKind() {
    const weekly = field('kind').value === 'weekly';
    $('#weekly').hidden = !weekly;
    $('#dated').hidden = weekly;
  }
  function open(index) {
    editing = index;
    const rule = code.schedule[index] ?? { days: [1, 2, 3, 4, 5], from: '11:00', until: '14:30', target: '' };
    field('kind').value = rule.days ? 'weekly' : 'dated';
    for (const box of field('day')) box.checked = (rule.days ?? []).includes(Number(box.value));
    field('from').value = rule.days ? rule.from : '11:00';
    field('until').value = rule.days ? rule.until : '14:30';
    field('start').value = rule.days ? '' : rule.from;
    field('end').value = rule.days ? '' : rule.until;
    field('target').value = shortAddress(rule.target);
    $('#rule-error').textContent = '';
    showKind();
    form.hidden = false;
    $('#add-rule').hidden = true;
    field('kind')[rule.days ? 0 : 1].focus();
  }
  function close() {
    form.hidden = true;
    $('#add-rule').hidden = code.schedule.length >= MAX_RULES;
  }
  function row(rule, index) {
    const change = element('button', { type: 'button', className: 'cx-btn', textContent: t('changeRule') });
    change.addEventListener('click', () => open(index));
    const remove = element('button', { type: 'button', className: 'cx-btn', textContent: t('removeEntry') });
    remove.addEventListener('click', async () => {
      $('#schedule-error').textContent = await save(code.schedule.filter((_, i) => i !== index), zone());
      close();
      $('#add-rule').focus();
    });
    const time = element('span', { className: 'cx-value', textContent: describe(rule) });
    if (index === code.activeRule) time.append(' ', element('strong', { className: 'now', textContent: t('ruleNow') }));
    return element('li', { className: 'cx-row' }, element('div', { className: 'rule' }, time, element('strong', { textContent: shortAddress(rule.target), title: rule.target })), element('div', { className: 'cx-actions' }, change, remove));
  }

  form.addEventListener('change', (event) => { if (event.target.name === 'kind') showKind(); });
  $('#add-rule').addEventListener('click', () => open(code.schedule.length));
  $('#discard-rule').addEventListener('click', () => { close(); $('#add-rule').focus(); });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const target = field('target').value;
    const rule = field('kind').value === 'weekly'
      ? { days: [...field('day')].filter((box) => box.checked).map((box) => Number(box.value)), from: field('from').value, until: field('until').value, target }
      : { from: field('start').value, until: field('end').value, target };
    const rules = [...code.schedule];
    rules[editing] = rule;
    const problem = await save(rules, zone());
    $('#rule-error').textContent = problem;
    if (!problem) { close(); $('#add-rule').focus(); }
  });

  return function show(result) {
    code = result;
    $('#rules').hidden = $('#zone').hidden = !code.schedule.length;
    $('#rules').replaceChildren(...code.schedule.map(row));
    $('#zone').textContent = t('scheduleZone', { zone: zone().replaceAll('_', ' ') });
    if (form.hidden) close();
  };
}
