// Kinds: with one category on, a second row of chips narrows it to one kind, such as cafés or bars inside Food & drink.
// It shows the most common kinds in the circle, with their counts. Changing the category clears the choice.
// Cut: delete this file and its line in index.ts.
import type { Category } from '../core/categories.ts';
import type { Row } from '../core/nearby.ts';
import { kindLabel } from '../i18n.ts';
import type { Feature } from './api.ts';

const MAX_KINDS = 8;
let cat: Category | null = null; // the one category the kinds belong to
let kind: string | null = null;
let top: { kind: string; n: number }[] = [];

function only(active: ReadonlySet<Category>): Category | null {
  return active.size === 1 ? [...active][0] : null;
}

export const kinds: Feature = {
  id: 'kinds',
  filter(rows: Row[], ctx) {
    const c = only(ctx.active());
    if (c !== cat) { cat = c; kind = null; }
    if (!c) { top = []; return rows; }
    const count = new Map<string, number>();
    for (const r of rows) count.set(r.place.kind, (count.get(r.place.kind) ?? 0) + 1);
    top = [...count].map(([k, n]) => ({ kind: k, n })).sort((a, b) => b.n - a.n || a.kind.localeCompare(b.kind)).slice(0, MAX_KINDS);
    if (top.length < 2) { top = []; kind = null; return rows; }
    if (kind && !count.has(kind)) kind = null;
    return kind ? rows.filter((r) => r.place.kind === kind) : rows;
  },
  tools(ctx) {
    if (!cat || !top.length) return '';
    return top.map((t) => {
      const sel = t.kind === kind;
      return `<button type="button" class="chip tool kind${sel ? ' on' : ''}" data-feature="kinds" data-kind="${ctx.esc(t.kind)}" aria-pressed="${sel}"><span>${ctx.esc(kindLabel(t.kind, cat!, ctx.ui()))}</span><em>${t.n}</em></button>`;
    }).join('');
  },
  onTool(b, ctx) {
    const k = b.dataset.kind ?? null;
    kind = kind === k ? null : k;
    ctx.refresh();
  },
  reset() {
    kind = null;
  },
};
