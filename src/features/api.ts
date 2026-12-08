// The seam for optional features. Each feature is one file in this folder and one line in index.ts. Features never
// import each other, and the page works with none of them: delete the file and its line, and it is gone.
import type { Category } from '../core/categories.ts';
import type { Place, Row } from '../core/nearby.ts';
import type { UiLang } from '../core/text.ts';

export type FeatureCtx = {
  ui: () => UiLang;
  /** The categories switched on in the chips; empty means all. */
  active: () => ReadonlySet<Category>;
  /** Filter the list again and redraw it (no new data is loaded). */
  refresh: () => void;
  esc: (s: string) => string;
};

export type Feature = {
  id: string;
  /** Narrow the list after the category chips. Features run in the order of index.ts. */
  filter?: (rows: Row[], ctx: FeatureCtx) => Row[];
  /** Where the tool buttons go: at the start of the category chips, or in a row of their own under them (the default). */
  slot?: 'chips' | 'below';
  /** Tool buttons. Give each `data-feature="<id>"`. */
  tools?: (ctx: FeatureCtx) => string;
  /** A tap on one of this feature's tool buttons. */
  onTool?: (button: HTMLElement, ctx: FeatureCtx) => void;
  /** Extra HTML at the end of a place's detail sheet. */
  detail?: (place: Place, ctx: FeatureCtx) => string;
  /** A notice above the list while the feature's filter is on, such as what it leaves out. Buttons in it get onTool too. */
  note?: (ctx: FeatureCtx) => string;
  /** Switch the feature's filter off, so a place asked for by name shows whatever was filtered before. */
  reset?: () => void;
  /** A line for "Where your data goes" in About, when the feature sends anything. */
  privacy?: (ui: UiLang) => string;
};
