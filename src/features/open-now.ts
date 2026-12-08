// "Open now": a switch that keeps only the places whose hours say they are open at this moment.
// Places with unknown or unclear hours drop out while it is on, and the switch says how many are left.
// Cut: delete this file and its line in index.ts.
import type { Feature } from './api.ts';

const LABEL = { hu: 'Most nyitva', en: 'Open now' } as const;
// With the switch on, the places whose hours are unknown or unclear are left out: the page says how many, so they are
// not taken for closed.
const LEFT_OUT = {
  hu: (n: number) => `${n} helynek nincs vagy nem egyértelmű a nyitvatartása az OpenStreetMapen, ezek most nem látszanak.`,
  en: (n: number) => `${n} more ${n === 1 ? 'place has' : 'places have'} no clear opening hours on OpenStreetMap and ${n === 1 ? 'is' : 'are'} left out.`,
} as const;
const SHOW_ALL = { hu: 'Mutasd mind', en: 'Show all' } as const;
let on = false;
let lastOpen = 0;
let lastUnknown = 0;

export const openNow: Feature = {
  id: 'open-now',
  slot: 'chips',
  filter(rows) {
    const open = rows.filter((r) => r.hours?.state === 'open');
    lastOpen = open.length;
    lastUnknown = rows.filter((r) => !r.hours || r.hours.state === 'unclear').length;
    return on ? open : rows;
  },
  tools(ctx) {
    return `<button type="button" class="chip tool open-now${on ? ' on' : ''}" data-feature="open-now" aria-pressed="${on}"><span class="dot" aria-hidden="true"></span><span>${ctx.esc(LABEL[ctx.ui()])}</span><em>${lastOpen}</em></button>`;
  },
  note(ctx) {
    if (!on || !lastUnknown) return '';
    const ui = ctx.ui();
    return `<p class="notice">${ctx.esc(LEFT_OUT[ui](lastUnknown))} <button type="button" class="pill" data-feature="open-now">${ctx.esc(SHOW_ALL[ui])}</button></p>`;
  },
  onTool(_b, ctx) {
    on = !on;
    ctx.refresh();
  },
  reset() {
    on = false;
  },
};
