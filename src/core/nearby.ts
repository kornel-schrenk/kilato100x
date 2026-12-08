// The nearby list: which loaded places are within 1 km of the center, and in which order.
// Pure functions. The page calls `nearby` on every position change, filter change, order change and clock tick.

import { distanceM, RADIUS_M, type LatLon } from './geo.ts';
import type { Category } from './categories.ts';
import { hoursAt, type HoursState, type HoursStatus, type Local, type ParsedHours } from './hours.ts';

export type Place = {
  id: string;
  lat: number;
  lon: number;
  cat: Category;
  kind: string;
  name: string | null; // OSM name (or brand); null only for unnamed basics
  nameEn?: string;
  nameHu?: string;
  hours?: string; // the raw opening_hours value
  parsed?: ParsedHours; // filled in once when the place is loaded
  wiki?: WikiRef;
  addr?: string;
};

export type WikiRef = { hu?: string; en?: string; other?: Record<string, string> };

export type Order = 'nearest' | 'relevant';

export type Row = { place: Place; distance: number; hours: HoursStatus | null; score: number };

// "Most relevant" weights. They are the spec (docs/spec.md, "Most relevant") and sum to 1.
export const WEIGHTS = { distance: 0.4, wiki: 0.25, category: 0.2, open: 0.15 } as const;

// How much each category is "worth a look" for someone strolling, from 0 to 1.
export const CATEGORY_WEIGHT: Record<Category, number> = {
  sights: 1, culture: 0.8, food: 0.7, shops: 0.5, health: 0.4, services: 0.35, stay: 0.3, basics: 0.25,
};

// A Wikipedia article that matched no OSM place shows as a sight ("Notable place"), but nothing on the ground says it is
// a place to look at (it may be a company, a school or a former building), so it weighs as much as a shop.
export const NOTABLE_WEIGHT = 0.5;

// Open now counts fully, unclear or unknown hours count half, closed counts nothing.
export const OPEN_VALUE: Record<HoursState | 'none', number> = { open: 1, unclear: 0.5, none: 0.5, closed: 0 };

/** One score from 0 to 1 that weighs distance, category, a Wikipedia article and open now. */
export function score(distance: number, cat: Category, hasWiki: boolean, hours: HoursState | null, kind?: string): number {
  const closeness = Math.max(0, Math.min(1, 1 - distance / RADIUS_M));
  const s =
    WEIGHTS.distance * closeness +
    WEIGHTS.wiki * (hasWiki ? 1 : 0) +
    WEIGHTS.category * (kind === 'notable' ? NOTABLE_WEIGHT : CATEGORY_WEIGHT[cat]) +
    WEIGHTS.open * OPEN_VALUE[hours ?? 'none'];
  return Math.round(s * 1e9) / 1e9; // keep equal inputs equal across float noise
}

export function hasWiki(p: Place): boolean {
  return !!(p.wiki && (p.wiki.hu || p.wiki.en));
}

/** Compares rows for the nearest order: distance, then id. */
export function byNearest(a: Row, b: Row): number {
  return a.distance - b.distance || (a.place.id < b.place.id ? -1 : a.place.id > b.place.id ? 1 : 0);
}

/** Compares rows for the relevant order: score high to low, then distance, then id. */
export function byRelevant(a: Row, b: Row): number {
  return b.score - a.score || byNearest(a, b);
}

/**
 * The rows to show: every place within 1 km of the center that is in an active category (an empty set means all),
 * with its distance, hours and score, sorted in the chosen order.
 */
export function nearby(places: Iterable<Place>, center: LatLon, active: ReadonlySet<Category>, order: Order, now: Local): Row[] {
  const rows: Row[] = [];
  for (const place of places) {
    if (active.size && !active.has(place.cat)) continue;
    const distance = distanceM(center, place);
    if (distance > RADIUS_M) continue;
    const hours = place.hours && place.parsed ? hoursAt(place.parsed, now) : null;
    rows.push({ place, distance, hours, score: score(distance, place.cat, hasWiki(place), hours?.state ?? null, place.kind) });
  }
  rows.sort(order === 'nearest' ? byNearest : byRelevant);
  return rows;
}
