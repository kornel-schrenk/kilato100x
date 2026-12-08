// "Open now": a switch that keeps only the places whose hours say they are open at this moment.
// Places with unknown or unclear hours drop out while it is on, and the switch says how many are left.
// Cut: delete this file and its line in index.ts.
import type { Feature } from './api.ts';

const LABEL = { hu: 'Most nyitva', en: 'Open now' } as const;
let on = false;
let lastOpen = 0;

export const openNow: Feature = {
  id: 'open-now',
  slot: 'chips',
  filter(rows) {
    const open = rows.filter((r) => r.hours?.state === 'open');
    lastOpen = open.length;
    return on ? open : rows;
  },
  tools(ctx) {
    return `<button type="button" class="chip tool open-now${on ? ' on' : ''}" data-feature="open-now" aria-pressed="${on}"><span class="dot" aria-hidden="true"></span><span>${ctx.esc(LABEL[ctx.ui()])}</span><em>${lastOpen}</em></button>`;
  },
  onTool(_b, ctx) {
    on = !on;
    ctx.refresh();
  },
  reset() {
    on = false;
  },
};
