// Opening hours: a table of cases worked out by hand from the OSM opening_hours specification.
// Each row names the value, the Budapest wall-clock moment, and the answer a careful person reading the value would give.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { budapestLocal, easter, formatMinutes, hoursAt, hungarianHoliday, parseHours, weekdayOf, type Local } from '../../src/core/hours.ts';

const at = (iso: string): Local => {
  const [date, time] = iso.split(' ');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return { y, m, d, wd: weekdayOf(y, m, d), min: hh * 60 + mm };
};

// 2026-12-08 is a Tuesday. 2026-12-12 a Saturday. 2026-12-13 a Sunday. 2026-12-25 (Friday) and 2027-03-15 (Monday) are holidays.
type Case = [value: string, when: string, state: 'open' | 'closed' | 'unclear', extra?: { until?: string | null; opensAt?: string | null; opensIn?: number; allDay?: boolean }];
const CASES: Case[] = [
  // 1-4: a weekday range, at the edges
  ['Mo-Fr 08:00-18:00', '2026-12-08 17:59', 'open', { until: '18:00' }],
  ['Mo-Fr 08:00-18:00', '2026-12-08 18:00', 'closed'],
  ['Mo-Fr 08:00-18:00', '2026-12-08 07:59', 'closed', { opensAt: '08:00' }],
  ['Mo-Fr 08:00-18:00', '2026-12-12 12:00', 'closed'],
  // 5-6: lunch break, back-to-back spans followed to the real closing time
  ['Mo-Fr 08:00-12:00,13:00-17:00', '2026-12-08 12:30', 'closed', { opensAt: '13:00' }],
  ['Mo-Fr 08:00-12:00,12:00-17:00', '2026-12-08 11:00', 'open', { until: '17:00' }],
  // 7-9: past midnight
  ['Mo-Su 10:00-02:00', '2026-12-12 01:59', 'open', { until: '02:00' }],
  ['Mo-Su 10:00-02:00', '2026-12-12 02:00', 'closed', { opensAt: '10:00' }],
  ['Fr 18:00-26:00', '2026-12-12 01:00', 'open', { until: '02:00' }], // Friday's hours run into Saturday
  // 10: a Friday night span is not open on Monday morning
  ['Fr 22:00-04:00', '2026-12-07 01:00', 'closed'],
  // 11-12: a later rule replaces an earlier one on the days it selects
  ['Mo-Sa 09:00-20:00; Sa 10:00-14:00', '2026-12-12 09:30', 'closed', { opensAt: '10:00' }],
  ['Mo-Sa 09:00-20:00; Sa 10:00-14:00', '2026-12-08 09:30', 'open', { until: '20:00' }],
  // 13-14: public holidays
  ['Mo-Fr 08:00-18:00; PH off', '2026-12-25 10:00', 'closed'],
  ['Mo-Su 08:00-20:00; PH 10:00-14:00', '2027-03-15 09:00', 'closed', { opensAt: '10:00' }],
  // 15: hours that never mention PH say nothing about a holiday, and banks and offices are shut then: no answer
  ['Mo-Fr 08:00-18:00', '2026-12-25 10:00', 'unclear'],
  // 16-17: always open, and an "off" day
  ['24/7', '2026-12-13 03:00', 'open', { allDay: true }],
  ['Mo-Sa 10:00-18:00; Su off', '2026-12-13 12:00', 'closed'],
  // 18-19: seasons
  ['Apr-Oct Mo-Su 10:00-18:00; Nov-Mar Mo-Su 10:00-16:00', '2026-12-08 17:00', 'closed'],
  ['Apr-Oct Mo-Su 10:00-18:00; Nov-Mar Mo-Su 10:00-16:00', '2026-07-01 17:00', 'open', { until: '18:00' }],
  // 20: a date range across the year end
  ['Dec 24-Jan 06 off; Mo-Fr 09:00-17:00', '2026-12-08 10:00', 'open', { until: '17:00' }],
  // 21: daylight saving: 2027-03-28 is the Sunday the clocks go from 02:00 to 03:00; 03:30 wall clock is inside 01:00-04:00
  // (it is Easter Sunday too, so the value names PH)
  ['Su,PH 01:00-04:00', '2027-03-28 03:30', 'open', { until: '04:00' }],
  // 22-23: tolerated spellings
  ['Mon-Fri 8:00-17:00', '2026-12-08 08:30', 'open', { until: '17:00' }],
  ['Mo-Fr: 08:00-17:00', '2026-12-08 08:30', 'open', { until: '17:00' }],
  // 24: a weekday range that wraps the week
  ['Fr-Mo 12:00-22:00', '2026-12-13 13:00', 'open', { until: '22:00' }],
  // 25: an additional rule adds to the day
  ['Mo-Fr 08:00-12:00, We 14:00-18:00', '2026-12-09 15:00', 'open', { until: '18:00' }],
  // 26-31: values the parser must not guess at
  ['Mo-Fr 09:00-17:00 "by appointment"', '2026-12-08 10:00', 'unclear'],
  ['sunrise-sunset', '2026-12-08 10:00', 'unclear'],
  ['Mo-Fr 10:00-18:00; SH off', '2026-12-08 10:00', 'unclear'],
  ['Mo-Su 11:00-22:30+', '2026-12-08 12:00', 'unclear'],
  ['Mo-Fr 08:00-17:00 || "by appointment"', '2026-12-08 10:00', 'unclear'],
  ['week 01-53/2 Fr 09:00-17:00', '2026-12-11 10:00', 'unclear'],
  // 32: a later normal rule for the day cuts the run-on from the night before in the specification, but most mappers mean
  // it open: no answer while the cut hours would run, an answer after them; an additional rule keeps the run-on.
  ['Mo-Fr 22:00-03:00; Sa 12:00-14:00', '2026-12-12 01:00', 'unclear'],
  ['Sa 16:00-03:00; Su 16:00-23:00', '2026-12-13 01:00', 'unclear'],
  ['Sa 16:00-03:00, Su 16:00-23:00', '2026-12-13 01:00', 'open', { until: '03:00' }],
  // 33-34: 24 December: unsure whether PH applies, so a PH rule only answers when both readings agree
  ['Mo-Su 08:00-20:00; PH off', '2026-12-24 10:00', 'unclear'],
  ['Mo-Su 08:00-20:00; PH off', '2026-12-24 21:00', 'closed'],
  // 35-36: each weekday is its own day (Tuesday here), and a rule with only times applies every day
  ['Tu 10:00-12:00', '2026-12-08 11:00', 'open', { until: '12:00' }],
  ['Tu 10:00-12:00', '2026-12-07 11:00', 'closed'],
  ['10:00-18:00', '2026-12-08 12:00', 'open', { until: '18:00' }],
  // 38-40: the words "closed" and "open", and dashes typed as en dashes
  ['Mo-Fr 09:00-17:00; Sa closed', '2026-12-12 12:00', 'closed'],
  ['Mo-Fr 09:00-17:00 open', '2026-12-08 10:00', 'open', { until: '17:00' }],
  ['Mo–Fr 09:00–17:00', '2026-12-08 10:00', 'open', { until: '17:00' }],
  // 41-45: whole months and their last day, a single first day, ranges of days with both ends inside
  ['Dec 10:00-12:00', '2026-12-31 11:00', 'open', { until: '12:00' }],
  ['Dec 10:00-12:00', '2026-11-30 11:00', 'closed'],
  ['Jan 10:00-12:00', '2027-01-31 11:00', 'open', { until: '12:00' }],
  ['Mo-Su 10:00-18:00; Jan 1 off', '2027-01-01 12:00', 'closed'],
  ['Mo-Su 10:00-18:00; Jan 1 off', '2027-01-02 12:00', 'open', { until: '18:00' }],
  ['Mo-Su 10:00-18:00; Dec 24-26 off', '2026-12-24 12:00', 'closed'],
  ['Mo-Su 10:00-18:00; Dec 24-26 off', '2026-12-26 12:00', 'closed'],
  ['Mo-Su 10:00-18:00; Dec 24-26 off', '2026-12-27 12:00', 'open', { until: '18:00' }],
  // 49-51: a month range across the year end to its last day, two months listed, a colon after the months
  ['Nov-Jan 10:00-16:00', '2027-01-31 12:00', 'open', { until: '16:00' }],
  ['Dec,Jan 10:00-12:00', '2027-01-15 11:00', 'open', { until: '12:00' }],
  ['Dec,Jan 10:00-12:00', '2026-12-15 15:00', 'closed'], // the listed months share the times; December is not open all day
  ['Oct-Apr: Mo-Fr 10:00-12:00', '2026-12-08 11:00', 'open', { until: '12:00' }],
  ['Mo-Su 08:00-20:00; Dec: PH off', '2026-12-25 12:00', 'closed'],
  // 53-55: always open with a day off, closed for good, and a span that comes back to its start is a whole day
  ['24/7; Dec 25 off', '2026-12-25 12:00', 'closed'],
  ['24/7; Dec 25 off', '2026-12-24 12:00', 'open', { allDay: true }],
  ['24/7 closed', '2026-12-08 12:00', 'closed'],
  ['Mo-Su 10:00-10:00', '2026-12-08 15:00', 'unclear'], // more often a typo than a whole day
  // 57-61: Hungarian holidays at the edges of the list, and a 24th that is not in December
  ['Mo-Su 10:00-18:00; PH off', '2027-01-01 12:00', 'closed'],
  ['Mo-Su 10:00-18:00; PH off', '2026-12-26 12:00', 'closed'],
  ['Mo-Su 10:00-18:00; PH off', '2026-12-27 12:00', 'open', { until: '18:00' }],
  ['Mo-Su 10:00-18:00; PH off', '2027-03-24 12:00', 'open', { until: '18:00' }],
  ['Mo-Su 10:00-18:00; PH off', '2027-08-20 12:00', 'closed'],
  // 62-67: closed for the rest of the day, the next opening up to a week ahead, and no guess when a holiday is unsure
  ['Mo-Fr 08:00-18:00', '2026-12-08 18:00', 'closed', { opensAt: '08:00', opensIn: 1 }],
  ['Mo-Fr 08:00-18:00', '2026-12-12 12:00', 'closed', { opensAt: '08:00', opensIn: 2 }],
  ['Mo-Su 10:00-18:00; PH off', '2026-12-24 19:00', 'closed', { opensAt: '10:00', opensIn: 3 }],
  ['Mo-Su 10:00-18:00; PH off', '2026-12-23 19:00', 'closed', { opensAt: null }],
  ['24/7 closed', '2026-12-08 12:00', 'closed', { opensAt: null }],
  ['Tu 09:00-12:00', '2026-12-08 13:00', 'closed', { opensAt: '09:00', opensIn: 7 }],
  // 68-69: an opening eight days ahead is past the week and not said; a span past midnight is not a whole day
  ['Dec 16 10:00-12:00', '2026-12-08 13:00', 'closed', { opensAt: null }],
  ['Mo-Su 10:00-02:00', '2026-12-08 23:00', 'open', { until: '02:00' }],
  // 70-79: the fourth review's holidays, bars after midnight and a typo
  ['Mo-Fr 08:00-18:00', '2026-12-24 10:00', 'unclear'], // 24 December, no PH
  ['24/7', '2026-12-25 12:00', 'open', { allDay: true }],
  ['Mo-Fr 08:00-18:00; Dec 25 off', '2026-12-25 12:00', 'closed'], // the value names the date
  ['Mo-Su 18:00-02:00', '2026-12-27 01:00', 'unclear'], // run-on from the evening of 26 December
  ['Mo-Su 18:00-02:00', '2026-12-27 20:00', 'open', { until: '02:00' }],
  ['Mo-Su 18:00-02:00', '2026-12-28 01:00', 'open', { until: '02:00' }],
  ['Mo-Fr 15:00-04:00; Sa 12:00-04:00; Su 09:00-04:00', '2026-12-13 00:30', 'unclear'], // Szimpla Kert, Saturday night
  ['Mo-Fr 15:00-04:00; Sa 12:00-04:00; Su 09:00-04:00', '2026-12-13 05:00', 'closed', { opensAt: '09:00' }],
  ['Mo-Fr 08:00-18:00', '2026-12-23 19:00', 'closed', { opensAt: null }], // no "opens tomorrow" on 24 December
  ['Mo-Fr 19:00-19:00', '2026-12-08 12:00', 'unclear'],
  // 80-86: the edges of those rules
  ['24/7; Su off', '2026-12-25 12:00', 'unclear'], // 24/7 with a weekday rule is not plain 24/7
  ['08:00-18:00', '2026-12-25 12:00', 'unclear'], // no weekday, no 24/7, no date: says nothing about the holiday
  ['Mo-Su 08:00-18:00; Dec 23-26 10:00-12:00', '2026-12-25 11:00', 'unclear'], // four days is a season, not the date
  ['Mo-Su 00:00-01:30,20:00-03:00', '2026-12-27 01:00', 'unclear'], // open either way, but until 01:30 or 03:00
  ['Mo-Su 08:00-20:00; PH 10:00-14:00', '2026-12-24 11:00', 'open', { until: null }], // open both ways, closing time unsure
  ['Mo-Su 18:00-02:00', '2026-12-08 00:00', 'open', { until: '02:00' }], // midnight itself, inside the run-on
  ['Mo-Fr 15:00-04:00; Sa 12:00-04:00; Su 09:00-04:00', '2026-12-13 04:00', 'closed', { opensAt: '09:00' }], // cut hours over
  ['Mo-Fr 15:00-04:00; Sa 12:00-04:00; Su 09:00-04:00', '2026-12-13 03:59', 'unclear'], // their last minute
  // 88-96: a whole day written as 00:00-24:00, and evening hours that run on into a holiday (review round 5)
  ['Mo-Su 00:00-24:00', '2026-12-08 03:00', 'open', { allDay: true }],
  ['00:00-24:00', '2026-12-08 23:59', 'open', { allDay: true }],
  ['Mo-Su 00:00-00:00', '2026-12-08 12:00', 'open', { allDay: true }],
  ['Mo-Fr 16:00-08:00; Sa-Su 00:00-24:00', '2026-12-12 03:00', 'open', { allDay: true }], // a doctor on call, Saturday
  ['Mo-Fr 16:00-08:00; Sa-Su 00:00-24:00', '2026-12-11 07:00', 'open', { until: '08:00' }], // Friday, from Thursday night
  ['Mo-Su 18:00-04:00', '2027-01-01 00:01', 'open', { until: '04:00' }], // New Year's Day, from 31 December
  ['Mo-Su 18:00-04:00', '2027-01-01 04:00', 'unclear'], // the holiday's own hours are not known
  ['Mo-Su 18:00-04:00', '2026-12-26 01:00', 'unclear'], // from 25 December, itself not known
  ['Mo-Th 18:00-04:00; Fr 10:00-12:00', '2027-01-01 01:00', 'unclear'], // cut by the Friday rule on an ordinary day too
  ['Th 18:00-04:00', '2027-01-01 00:30', 'open', { until: '04:00' }], // Thursday's hours, on Friday 1 January
  ['Fr 18:00-04:00', '2027-01-01 00:30', 'unclear'], // Friday's own hours start on the holiday, which they do not cover
  ['Mo-Su 10:00-34:00', '2026-12-08 12:00', 'unclear'], // a whole day past midnight is the same typo as 10:00-10:00
  ['Mo-Su 10:00-36:00', '2026-12-08 12:00', 'unclear'], // longer than a day
];

const hhmm = (min: number | undefined) => (min == null ? undefined : `${String(Math.floor((min % 1440) / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`);

for (const [i, [value, when, state, extra]] of CASES.entries()) {
  test(`hours ${i + 1}: "${value}" at ${when} is ${state}`, () => {
    const r = hoursAt(parseHours(value), at(when));
    assert.equal(r.state, state, `reason: ${r.reason ?? '-'}`);
    if (extra?.until) assert.equal(hhmm(r.until), extra.until);
    if (extra?.until === null) assert.equal(r.until, undefined, 'no closing time is guessed');
    if (extra?.opensAt) assert.equal(hhmm(r.opensAt), extra.opensAt);
    if (extra?.opensAt === null) assert.equal(r.opensAt, undefined, 'no opening is guessed');
    if (extra?.opensAt) assert.equal(r.opensIn, extra.opensIn, 'days ahead');
    if (extra?.allDay) assert.equal(r.allDay, true);
  });
}

test('the table has at least 25 hand-worked cases', () => assert.ok(CASES.length >= 25));

test('Easter and the Hungarian public holidays', () => {
  assert.deepEqual(easter(2026), { m: 4, d: 5 });
  assert.deepEqual(easter(2027), { m: 3, d: 28 });
  assert.equal(hungarianHoliday(2026, 4, 3), true); // Good Friday
  assert.equal(hungarianHoliday(2026, 4, 6), true); // Easter Monday
  assert.equal(hungarianHoliday(2026, 5, 25), true); // Whit Monday
  assert.equal(hungarianHoliday(2026, 10, 23), true);
  assert.equal(hungarianHoliday(2026, 12, 24), 'unsure');
  assert.equal(hungarianHoliday(2026, 12, 8), false);
});

test('Budapest wall clock, whatever the machine time zone', () => {
  // 2026-07-01 10:30 UTC is 12:30 in Budapest (summer time); 2026-12-08 10:30 UTC is 11:30 (winter time).
  assert.deepEqual(budapestLocal(new Date('2026-07-01T10:30:00Z')), { y: 2026, m: 7, d: 1, wd: 2, min: 12 * 60 + 30 });
  assert.deepEqual(budapestLocal(new Date('2026-12-08T10:30:00Z')), { y: 2026, m: 12, d: 8, wd: 1, min: 11 * 60 + 30 });
});

test('parse failures are reported, never thrown', () => {
  const bad = [
    '', '   ', 'xyz', 'Mo-', '25:00-26:00', 'Mo-Fr 08:00', '"closed for renovation"', 'Feb 30 off',
    // a day past the end of each month
    'Jan 32 off', 'Mar 32 off', 'Apr 31 off', 'May 32 off', 'Jun 31 off', 'Jul 32 off', 'Aug 32 off', 'Sep 31 off', 'Oct 32 off', 'Nov 31 off', 'Dec 32 off',
    // times that do not exist, a span with no end, times then off, an empty rule, two rules with nothing between them
    'Mo-Su 10:00-49:00', 'Mo 10:60-12:00', 'Mo-Fr 10:00-', 'Mo 10:00-12:00 off', 'Mo-Fr 09:00-17:00;; Sa 10:00-12:00', 'Mo-Fr 09:00-12:00 Sa 10:00-12:00',
    // a range that mixes a month with a date
    'Dec-Jan 6 10:00-12:00', 'Dec 24-Jan 10:00-12:00',
  ];
  for (const v of bad) {
    let p;
    assert.doesNotThrow(() => { p = parseHours(v); }, v);
    assert.equal(p!.ok, false, v);
  }
  for (const v of ['Feb 29 off', 'Apr 30 off', 'Jan 31 off', 'Su, Dec 24 10:00-12:00']) assert.equal(parseHours(v).ok, true, v);
});

test('minutes as a clock time, folding times past midnight back into the day', () => {
  assert.equal(formatMinutes(0), '00:00');
  assert.equal(formatMinutes(9 * 60 + 5), '09:05');
  assert.equal(formatMinutes(1439), '23:59');
  assert.equal(formatMinutes(1440), '00:00');
  assert.equal(formatMinutes(26 * 60), '02:00');
});

test('hours: hours that run on into a holiday close at that minute of the holiday, not a day later', () => {
  const r = hoursAt(parseHours('Mo-Su 18:00-04:00'), { y: 2027, m: 1, d: 1, wd: 4, min: 1 });
  assert.equal(r.state, 'open');
  assert.equal(r.until, 240);
});

