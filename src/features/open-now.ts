// "Open now": a switch that keeps only the places whose hours say they are open at this moment.
// Places with unknown or unclear hours drop out while it is on, and the switch says how many are left.
// Cut: delete this file and its line in index.ts.
import type { Feature } from './api.ts';

const LABEL = { hu: 'Most nyitva', en: 'Open now' } as const;
// With the switch on, the places whose hours are unknown or unclear are left out: one quiet line says how many, so they
// are not taken for closed. The switch itself turns the filter off; the line takes no more room than one line of text.
const LEFT_OUT = {
  hu: (n: number) => `${n} hely nyitvatartása nem ismert, ezek kimaradtak.`,
  en: (n: number) => `${n} more without known hours ${n === 1 ? 'is' : 'are'} left out.`,
} as const;
// On a public holiday most places have hours that only say nothing about the holiday: they are known, not missing.
const LEFT_OUT_HOLIDAY = {
  hu: (n: number) => `${n} hely kimaradt: nincs nyitvatartásuk, vagy ünnepnapon nem biztos.`,
  en: (n: number) => `${n} more ${n === 1 ? 'is' : 'are'} left out: no hours, or hours that are not sure on a public holiday.`,
} as const;
let on = false;
let lastOpen = 0;
let lastUnknown = 0;
let lastHoliday = false;

export const openNow: Feature = {
  id: 'open-now',
  slot: 'chips',
  filter(rows) {
    const open = rows.filter((r) => r.hours?.state === 'open');
    lastOpen = open.length;
    lastUnknown = rows.filter((r) => !r.hours || r.hours.state === 'unclear').length;
    lastHoliday = rows.some((r) => r.hours?.state === 'unclear' && !!r.hours.reason?.startsWith('public holiday'));
    return on ? open : rows;
  },
  tools(ctx) {
    return `<button type="button" class="chip tool open-now${on ? ' on' : ''}" data-feature="open-now" aria-pressed="${on}"><span class="dot" aria-hidden="true"></span><span>${ctx.esc(LABEL[ctx.ui()])}</span><em>${lastOpen}</em></button>`;
  },
  note(ctx) {
    if (!on || !lastUnknown) return '';
    const ui = ctx.ui();
    return `<p class="feature-note">${ctx.esc((lastHoliday ? LEFT_OUT_HOLIDAY : LEFT_OUT)[ui](lastUnknown))}</p>`;
  },
  onTool(_b, ctx) {
    on = !on;
    ctx.refresh();
  },
  reset() {
    on = false;
  },
};
