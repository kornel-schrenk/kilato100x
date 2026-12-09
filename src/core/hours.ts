// Opening hours: a parser for the common part of the OpenStreetMap `opening_hours` syntax, and the open-now answer.
//
// The rule is "unknown over wrong". A value is either understood completely or not at all: anything outside the grammar
// below makes the whole value unclear, and the page then says "Hours unclear" instead of guessing.
//
// Understood: `24/7`; rules separated by `;` (a later rule replaces earlier ones on the days it selects) and additional
// rules joined by `,` (they add to the day); month ranges and dates (`Apr-Oct`, `Dec 24`, `Dec 24-26`, `Dec 24-Jan 06`);
// weekday lists and ranges (`Mo-Fr`, `Mo,We,Fr`, `Fr-Mo`); `PH` for Hungarian public holidays; times and time lists
// (`08:00-12:00,13:00-17:00`), spans past midnight (`22:00-02:00`, `18:00-26:00`); the modifiers `off`, `closed` and `open`.
// Tolerated: one-digit hours (`8:00`), three-letter English weekdays (`Mon-Fri`), a colon after the selectors (`Mo-Fr: ...`).
// Not understood, so unclear: comments, `||` fallbacks, `SH` school holidays, `unknown`, open ends (`18:00+`), years, weeks,
// nth weekdays (`Mo[1]`), offsets, intervals, and sun times (`sunrise`, `sunset`, `dusk`, `dawn`).
//
// Times are evaluated on the wall clock in Budapest, whatever the phone's own time zone is.

export type Local = { y: number; m: number; d: number; wd: number; min: number }; // m 1-12, wd 0 = Monday, min 0-1439

export type HoursState = 'open' | 'closed' | 'unclear';
/** opensAt with opensIn: the place opens that many days ahead (1 = tomorrow, at most 7), at that minute of the day. */
export type HoursStatus = { state: HoursState; until?: number; opensAt?: number; opensIn?: number; allDay?: boolean; reason?: string };

type DateRange = { fm: number; fd: number; tm: number; td: number }; // inclusive, month 1-12, day 1-31
type Rule = {
  index: number;
  months: DateRange[] | null; // null: every date
  weekdays: Set<number> | null; // null with ph false: every day
  ph: boolean; // PH named in the weekday selector
  times: [number, number][]; // minutes from 00:00 of the selected day, end may pass 1440
  closed: boolean;
  additional: boolean; // joined to the rule before with ","
  is247?: boolean; // written as 24/7
};
export type ParsedHours = { ok: true; rules: Rule[]; usesPH: boolean } | { ok: false; reason: string };

const WEEKDAYS: Record<string, number> = { mo: 0, tu: 1, we: 2, th: 3, fr: 4, sa: 5, su: 6, mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6 };
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

type Tok =
  | { t: 'time'; v: number }
  | { t: 'wd'; v: number }
  | { t: 'month'; v: number }
  | { t: 'num'; v: number }
  | { t: 'ph' }
  | { t: '247' }
  | { t: 'mod'; v: 'off' | 'open' }
  | { t: 'p'; v: '-' | ',' | ';' | ':' }
  | { t: 'bad'; v: string };

function tokenize(src: string): Tok[] | string {
  const out: Tok[] = [];
  let i = 0;
  const s = src.replace(/[–—−]/g, '-'); // en dash, em dash and minus sign read as "-"
  while (i < s.length) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === ' ') { i++; continue; }
    if (c === '"') return 'comment';
    if (s.startsWith('||', i)) return 'fallback rule (||)';
    if (s.startsWith('24/7', i)) { out.push({ t: '247' }); i += 4; continue; }
    const time = /^(\d{1,2}):(\d{2})/.exec(s.slice(i));
    if (time) {
      const h = Number(time[1]);
      const mi = Number(time[2]);
      if (mi > 59 || h > 48) return `bad time ${time[0]}`;
      out.push({ t: 'time', v: h * 60 + mi });
      i += time[0].length;
      continue;
    }
    const num = /^\d+/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: Number(num[0]) }); i += num[0].length; continue; }
    const word = /^[A-Za-z]+/.exec(s.slice(i));
    if (word) {
      const w = word[0].toLowerCase();
      i += word[0].length;
      if (w in WEEKDAYS && (w.length === 2 || w.length === 3)) out.push({ t: 'wd', v: WEEKDAYS[w] });
      else if (w in MONTHS) out.push({ t: 'month', v: MONTHS[w] });
      else if (w === 'ph') out.push({ t: 'ph' });
      else if (w === 'off' || w === 'closed') out.push({ t: 'mod', v: 'off' });
      else if (w === 'open') out.push({ t: 'mod', v: 'open' });
      else return `not understood: ${word[0]}`; // SH, unknown, sunrise, week, easter and anything else
      continue;
    }
    if (c === '-' || c === ',' || c === ';' || c === ':') { out.push({ t: 'p', v: c }); i++; continue; }
    return `not understood: ${c}`;
  }
  return out;
}

class Fail extends Error {}

/** Parses an `opening_hours` value. Never throws: anything outside the grammar comes back as `{ ok: false }`. */
export function parseHours(value: string | undefined | null): ParsedHours {
  if (value == null || !value.trim()) return { ok: false, reason: 'empty' };
  const toks = tokenize(value);
  if (typeof toks === 'string') return { ok: false, reason: toks };
  let pos = 0;
  const peek = (k = 0) => toks[pos + k];
  const isP = (tok: Tok | undefined, v: string) => tok?.t === 'p' && tok.v === v;
  const fail = (why: string): never => { throw new Fail(why); };

  function day(month: number): number {
    const tok = peek();
    if (tok?.t !== 'num') fail('date needs a day');
    const d = (tok as { v: number }).v;
    if (d < 1 || d > DAYS_IN_MONTH[month - 1]) fail(`no day ${d} in month ${month}`);
    pos++;
    return d;
  }

  function monthRange(): DateRange {
    const fm = (peek() as { v: number }).v;
    pos++;
    let fd = 0;
    if (peek()?.t === 'num') fd = day(fm);
    if (!isP(peek(), '-')) return fd ? { fm, fd, tm: fm, td: fd } : { fm, fd: 1, tm: fm, td: DAYS_IN_MONTH[fm - 1] };
    pos++; // "-"
    const next = peek();
    if (next?.t === 'month') {
      const tm = next.v;
      pos++;
      if (peek()?.t === 'num') {
        const td = day(tm);
        if (!fd) fail('month range mixes a month and a date');
        return { fm, fd, tm, td };
      }
      if (fd) fail('month range mixes a date and a month');
      return { fm, fd: 1, tm, td: DAYS_IN_MONTH[tm - 1] };
    }
    if (next?.t === 'num' && fd) return { fm, fd, tm: fm, td: day(fm) };
    return fail('month range is incomplete');
  }

  function monthSel(): DateRange[] | null {
    if (peek()?.t !== 'month') return null;
    const out = [monthRange()];
    while (isP(peek(), ',') && peek(1)?.t === 'month') { pos++; out.push(monthRange()); }
    return out;
  }

  function weekdaySel(): { set: Set<number> | null; ph: boolean } {
    let set: Set<number> | null = null;
    let ph = false;
    let any = false;
    for (;;) {
      const tok = peek();
      if (tok?.t === 'ph') { ph = true; any = true; pos++; }
      else if (tok?.t === 'wd') {
        any = true;
        pos++;
        set ??= new Set();
        if (isP(peek(), '-') && peek(1)?.t === 'wd') {
          const to = (peek(1) as { v: number }).v;
          pos += 2;
          for (let d = tok.v; ; d = (d + 1) % 7) { set.add(d); if (d === to) break; }
        } else set.add(tok.v);
      } else break;
      if (isP(peek(), ',') && (peek(1)?.t === 'wd' || peek(1)?.t === 'ph')) { pos++; continue; }
      break;
    }
    if (!any) return { set: null, ph: false };
    return { set, ph };
  }

  function timeSpans(): [number, number][] {
    const out: [number, number][] = [];
    while (peek()?.t === 'time') {
      const from = (peek() as { v: number }).v;
      pos++;
      if (!isP(peek(), '-')) fail('open end or single time');
      pos++;
      const toTok = peek();
      if (toTok?.t !== 'time') fail('time span needs an end');
      let to = (toTok as { v: number }).v;
      pos++;
      if (from >= 1440) fail('start after 24:00');
      // "00:00-24:00" (and "00:00-00:00") is how a whole day is usually written. Any other span that ends when it starts,
      // "19:00-19:00", is far more often a typo (07:00-19:00) than a whole day: unknown over wrong.
      if (from === 0 && (to === 0 || to === 1440)) to = 1440;
      else if (to === from || to === from + 1440) fail('a span that ends when it starts');
      if (to < from) to += 1440; // past midnight
      if (to - from > 1440) fail('span longer than a day');
      out.push([from, to]);
      if (isP(peek(), ',') && peek(1)?.t === 'time') { pos++; continue; }
      break;
    }
    return out;
  }

  const rules: Rule[] = [];
  let usesPH = false;
  try {
    let additional = false;
    for (;;) {
      const startPos = pos;
      let rule: Rule;
      if (peek()?.t === '247') {
        pos++;
        rule = { index: rules.length, months: null, weekdays: null, ph: false, times: [[0, 1440]], closed: false, additional, is247: true };
        if (peek()?.t === 'mod') {
          const m = (peek() as { v: string }).v;
          pos++;
          if (m === 'off') { rule.closed = true; rule.times = []; }
        }
      } else {
        const months = monthSel();
        if (months && isP(peek(), ':') && ['wd', 'ph', 'time'].includes(peek(1)?.t ?? '')) pos++; // tolerated "Oct-Apr: Mo-Fr ..."
        const wd = weekdaySel();
        if (wd.ph) usesPH = true;
        if ((months || wd.set || wd.ph) && isP(peek(), ':') && peek(1)?.t === 'time') pos++; // tolerated "Mo-Fr: 08:00-18:00"
        const times = timeSpans();
        let closed = false;
        if (peek()?.t === 'mod') {
          const m = (peek() as { v: string }).v;
          pos++;
          if (m === 'off') {
            if (times.length) fail('times followed by off');
            closed = true;
          }
        }
        if (pos === startPos) fail('empty or unknown rule');
        rule = {
          index: rules.length, months, weekdays: wd.set, ph: wd.ph,
          times: closed ? [] : times.length ? times : [[0, 1440]], closed, additional,
        };
      }
      rules.push(rule);
      if (pos >= toks.length) break;
      if (isP(peek(), ';')) {
        pos++;
        additional = false;
        if (pos >= toks.length) break; // a trailing ";" is harmless
        continue;
      }
      if (isP(peek(), ',')) { pos++; additional = true; continue; }
      fail('unexpected text after a rule');
    }
  } catch (e) {
    if (e instanceof Fail) return { ok: false, reason: e.message };
    throw e;
  }
  return { ok: true, rules, usesPH };
}

// ---- calendar ----

/** Weekday of a date, 0 = Monday. */
export function weekdayOf(y: number, m: number, d: number): number {
  return (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
}

type Day = { readonly y: number; readonly m: number; readonly d: number; readonly wd: number };
const dayCache = new Map<number, Day>();
/** A date n days on. Asked for every place on every list update, so each answer is kept (a few dozen days a visit). */
function addDays(y: number, m: number, d: number, n: number): Day {
  const key = ((y * 13 + m) * 32 + d) * 64 + n + 32;
  let v = dayCache.get(key);
  if (!v) {
    const t = new Date(Date.UTC(y, m - 1, d + n));
    v = Object.freeze({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate(), wd: (t.getUTCDay() + 6) % 7 });
    dayCache.set(key, v);
  }
  return v;
}

/** Easter Sunday (Gregorian), by the anonymous algorithm. */
export function easter(y: number): { m: number; d: number } {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, mm = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * mm + 114) / 31);
  const day = ((h + l - 7 * mm + 114) % 31) + 1;
  return { m: month, d: day };
}

/**
 * Whether a date is a Hungarian public holiday: New Year, 15 March, Good Friday, Easter Sunday and Monday, 1 May,
 * Whit Sunday and Monday, 20 August, 23 October, 1 November, 25 and 26 December.
 * 24 December answers 'unsure': shops close early and the rules have changed, so a `PH` rule that day is not trusted.
 */
export function hungarianHoliday(y: number, m: number, d: number): boolean | 'unsure' {
  // Asked for every place on every list update: the answer for a day is worked out once.
  const key = y * 10000 + m * 100 + d;
  let v = holidayCache.get(key);
  if (v === undefined) { v = holidayOf(y, m, d); holidayCache.set(key, v); }
  return v;
}
const holidayCache = new Map<number, boolean | 'unsure'>();

function holidayOf(y: number, m: number, d: number): boolean | 'unsure' {
  const fixed = [[1, 1], [3, 15], [5, 1], [8, 20], [10, 23], [11, 1], [12, 25], [12, 26]];
  if (fixed.some(([fm, fd]) => fm === m && fd === d)) return true;
  if (m === 12 && d === 24) return 'unsure';
  const e = easter(y);
  for (const offset of [-2, 0, 1, 49, 50]) {
    const h = addDays(y, e.m, e.d, offset);
    if (h.m === m && h.d === d) return true;
  }
  return false;
}

// ---- evaluation ----

function inDateRange(m: number, d: number, r: DateRange): boolean {
  const v = m * 100 + d;
  const from = r.fm * 100 + r.fd;
  const to = r.tm * 100 + r.td;
  return from <= to ? v >= from && v <= to : v >= from || v <= to; // a range may wrap the year end (Nov-Feb)
}

function applies(rule: Rule, day: { m: number; d: number; wd: number }, holiday: boolean): boolean {
  if (rule.months && !rule.months.some((r) => inDateRange(day.m, day.d, r))) return false;
  if (!rule.weekdays && !rule.ph) return true;
  if (rule.weekdays?.has(day.wd)) return true;
  return rule.ph && holiday;
}

type DayPlan = { spans: { from: number; to: number; rule: number }[]; lastOverride: number };

function planDay(rules: Rule[], day: { m: number; d: number; wd: number }, holiday: boolean): DayPlan {
  let spans: DayPlan['spans'] = [];
  let lastOverride = -1;
  for (const rule of rules) {
    if (!applies(rule, day, holiday)) continue;
    if (!rule.additional || rule.closed) { spans = []; lastOverride = rule.index; }
    for (const [from, to] of rule.times) spans.push({ from, to, rule: rule.index });
  }
  return { spans, lastOverride };
}

/**
 * Hours that do not name `PH` say nothing about public holidays, and on most of them banks, offices and many shops are
 * shut whatever their weekday hours say. Such hours are trusted on a holiday (or on 24 December) only when they are
 * 24/7 with no weekday rule, or when a rule names that very date, such as `Dec 25 off` or `Dec 24 10:00-14:00`.
 */
function holidayBlind(rules: Rule[], day: { y: number; m: number; d: number }): boolean {
  if (hungarianHoliday(day.y, day.m, day.d) === false) return false;
  if (rules.some((r) => r.is247) && rules.every((r) => !r.weekdays)) return false;
  const datedToday = (r: Rule) => !!r.months?.some((g) => g.fm === g.tm && g.td - g.fd <= 2 && inDateRange(day.m, day.d, g));
  return !rules.some(datedToday);
}

/**
 * Whether the place is open at a Budapest wall-clock minute, and until when (open) or from when (closed, later today).
 * On a day whose holiday status is uncertain, both readings are evaluated, and only an answer they agree on is given.
 * Hours that do not name `PH` give no answer on a public holiday, nor early the next morning where hours from the
 * holiday evening would decide it.
 */
export function hoursAt(parsed: ParsedHours, local: Local): HoursStatus {
  if (!parsed.ok) return { state: 'unclear', reason: parsed.reason };
  const prev = addDays(local.y, local.m, local.d, -1);
  if (!parsed.usesPH) {
    if (holidayBlind(parsed.rules, local)) {
      // Hours that began on an ordinary evening still hold past midnight into the holiday ("until 04:00" on 31 December).
      const carried = holidayBlind(parsed.rules, prev) ? null : runOn(parsed.rules, local);
      return carried ?? { state: 'unclear', reason: 'public holiday' };
    }
    if (holidayBlind(parsed.rules, prev)) {
      const a = evaluate(parsed.rules, local, false, false);
      const b = evaluate(parsed.rules, local, false, false, true);
      if (a.state !== b.state || a.until !== b.until) return { state: 'unclear', reason: 'public holiday yesterday' };
      return a;
    }
  }
  const options = (h: boolean | 'unsure'): boolean[] => (h === 'unsure' ? [false, true] : [h]);
  const todayOpts = parsed.usesPH ? options(hungarianHoliday(local.y, local.m, local.d)) : [false];
  const prevOpts = parsed.usesPH ? options(hungarianHoliday(prev.y, prev.m, prev.d)) : [false];
  const answers: HoursStatus[] = [];
  for (const hToday of todayOpts) for (const hPrev of prevOpts) answers.push(evaluate(parsed.rules, local, hToday, hPrev));
  const first = answers[0];
  if (answers.every((a) => a.state === first.state && a.until === first.until && a.opensAt === first.opensAt && a.opensIn === first.opensIn && a.allDay === first.allDay)) return first;
  if (answers.every((a) => a.state === first.state)) return { state: first.state };
  return { state: 'unclear', reason: 'depends on whether 24 December counts as a holiday' };
}

/**
 * On a day whose own hours are not known: open while a span from yesterday runs on past midnight, unless a later rule
 * would cut it (then nothing is said, as on an ordinary day).
 */
function runOn(rules: Rule[], local: Local): HoursStatus | null {
  const prev = addDays(local.y, local.m, local.d, -1);
  const today = planDay(rules, { m: local.m, d: local.d, wd: local.wd }, false);
  const late = planDay(rules, prev, false).spans.filter((s) => s.to > 1440 && local.min < s.to - 1440);
  if (!late.length || late.some((s) => today.lastOverride > s.rule)) return null;
  return { state: 'open', until: Math.max(...late.map((s) => s.to - 1440)) };
}

/** prevGone: yesterday's hours are not known (a holiday), so nothing runs on from them. */
function evaluate(rules: Rule[], local: Local, hToday: boolean, hPrev: boolean, prevGone = false): HoursStatus {
  const today = { m: local.m, d: local.d, wd: local.wd };
  const prev = addDays(local.y, local.m, local.d, -1);
  const parsed = { rules };
  const t = local.min;
  const plan = planDay(parsed.rules, today, hToday);
  const prevPlan = planDay(parsed.rules, prev, hPrev);
  // Spans from yesterday that run past midnight, shifted to today.
  // A later normal rule that selects today replaces everything earlier for today, the hours that run on from yesterday
  // included: the specification's own example, "Sa 16:00-03:00; Su 16:00-23:00", is closed early on Sunday morning,
  // and "Sa 16:00-03:00, Su 16:00-23:00" (an additional rule) is open then.
  const late = prevGone ? [] : prevPlan.spans.filter((s) => s.to > 1440);
  const spill = late.filter((s) => !(plan.lastOverride > s.rule)).map((s) => ({ from: 0, to: s.to - 1440, rule: s.rule }));
  // The specification cuts those hours, but most people who write "Sa 12:00-04:00; Su 09:00-04:00" mean the bar is open
  // at 00:30 on Sunday. While a cut span would have run, the page does not say "Closed": it says it cannot tell.
  const cut = late.some((s) => plan.lastOverride > s.rule && t < s.to - 1440);
  const spans = [...spill, ...plan.spans].sort((a, b) => a.from - b.from);
  const open = spans.find((s) => s.from <= t && t < s.to);
  if (open) {
    // Follow back-to-back spans (08:00-12:00,12:00-18:00) to the real closing time.
    let until = open.to;
    let start = open.from;
    for (let grew = true; grew; ) {
      grew = false;
      for (const s of spans) {
        if (s.from <= until && s.to > until) { until = s.to; grew = true; }
        if (s.to >= start && s.from < start) { start = s.from; grew = true; }
      }
    }
    if (start === 0 && until >= 1440) return { state: 'open', allDay: true };
    return { state: 'open', until };
  }
  if (cut) return { state: 'unclear', reason: "a later rule cuts yesterday's hours past midnight" };
  const next = spans.filter((s) => s.from > t).sort((a, b) => a.from - b.from)[0];
  if (next) return { state: 'closed', opensAt: next.from };
  const later = nextOpening(rules, local);
  return later ? { state: 'closed', ...later } : { state: 'closed' };
}

/**
 * Closed for the rest of today: the first day of the next seven on which the place opens, and when. A day whose
 * holiday status is uncertain counts only when both readings agree, otherwise nothing is said: no guessed opening.
 */
function nextOpening(rules: Rule[], local: Local): { opensAt: number; opensIn: number } | null {
  const usesPH = rules.some((r) => r.ph);
  for (let k = 1; k <= 7; k++) {
    const day = addDays(local.y, local.m, local.d, k);
    if (!usesPH && holidayBlind(rules, day)) return null; // a holiday on the way: no promise past it
    const h = usesPH ? hungarianHoliday(day.y, day.m, day.d) : false;
    const firsts = (h === 'unsure' ? [false, true] : [h]).map((hol) => {
      const spans = planDay(rules, day, hol).spans;
      return spans.length ? Math.min(...spans.map((s) => s.from)) : null;
    });
    if (firsts.some((f) => f !== firsts[0])) return null;
    if (firsts[0] != null) return { opensAt: firsts[0], opensIn: k };
  }
  return null;
}

/** The Budapest wall clock for an instant. */
export function budapestLocal(date: Date): Local {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Budapest', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const y = get('year'), m = get('month'), d = get('day');
  return { y, m, d, wd: weekdayOf(y, m, d), min: get('hour') * 60 + get('minute') };
}

/** Minutes as HH:MM, with times past midnight folded back into the day (26:00 shows as 02:00). */
export function formatMinutes(min: number): string {
  const v = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`;
}
