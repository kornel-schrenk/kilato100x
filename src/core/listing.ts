// The nearby list as plain data and the steps that change it. The page keeps one ListState and calls these functions;
// verify/nearby-check.mjs explores them with the property checker. Pure: no DOM, no clock, no network.
//
// Steps: move the center (a location fix, a tap or a search), switch a category or all of them, switch the order,
// set the clock, and record that a data cell has loaded. `listOf` gives the rows the page shows for a state.

import type { Category } from './categories.ts';
import { CATEGORIES } from './categories.ts';
import { cellKey, cellsForCircle, distanceM, inPolygons, type LatLon, type Polygon } from './geo.ts';
import { weekdayOf, type Local } from './hours.ts';
import { nearby, type Order, type Place, type Row } from './nearby.ts';

/** A location fix nearer than this to the current center is ignored, so GPS jitter does not reshuffle the list. */
export const MIN_MOVE_M = 15;

export type ListState = {
  center: LatLon | null;
  /** The center lies outside the Budapest boundary: the list is empty and the page says it covers Budapest only. */
  outside: boolean;
  /** Categories switched on, in CATEGORIES order. Empty means all. */
  active: Category[];
  order: Order;
  /** The Budapest wall clock the open-now state is worked out for. */
  now: Local;
  /** Keys of the data cells that have loaded, sorted. */
  loaded: string[];
};

/** What the steps read but never change: the city boundary and the places in each data cell. */
export type World = { boundary: Polygon[]; cell: (key: string) => Place[] };

export function initialList(now: Local): ListState {
  return { center: null, outside: false, active: [], order: 'nearest', now, loaded: [] };
}

/**
 * Move the center. A fix less than MIN_MOVE_M from the current center leaves the state as it was, unless `force` is set
 * (a tap, a search hit or "back to me" always moves). Coordinates must be finite numbers.
 */
export function moveTo(s: ListState, c: LatLon, w: World, force = false): ListState {
  if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon) || Math.abs(c.lat) > 90 || Math.abs(c.lon) > 180) throw new Error('not a position');
  if (s.center && !force && distanceM(s.center, c) < MIN_MOVE_M) return s;
  return { ...s, center: { lat: c.lat, lon: c.lon }, outside: !inPolygons(c, w.boundary) };
}

/** Switch one category on or off; `null` is the All chip, which switches every category off (so all show). */
export function toggleCategory(s: ListState, cat: Category | null): ListState {
  if (cat === null) return { ...s, active: [] };
  if (!CATEGORIES.includes(cat)) throw new Error(`not a category: ${String(cat)}`);
  const on = new Set(s.active);
  if (on.has(cat)) on.delete(cat);
  else on.add(cat);
  return { ...s, active: CATEGORIES.filter((c) => on.has(c)) };
}

export function setOrder(s: ListState, order: Order): ListState {
  if (order !== 'nearest' && order !== 'relevant') throw new Error(`not an order: ${String(order)}`);
  return { ...s, order };
}

/**
 * Set the clock to a Budapest wall-clock time: the page reads the time every minute and when it comes back into view.
 * The time must be a real one: whole minutes from 0 to 1439, and a weekday that matches the date.
 */
export function setNow(s: ListState, now: Local): ListState {
  const { y, m, d, wd, min } = now;
  const whole = [y, m, d, wd, min].every(Number.isInteger);
  const day = new Date(Date.UTC(y, m - 1, d));
  const realDay = whole && day.getUTCFullYear() === y && day.getUTCMonth() === m - 1 && day.getUTCDate() === d;
  if (!realDay || min < 0 || min > 1439 || wd !== weekdayOf(y, m, d)) throw new Error('not a time');
  return { ...s, now: { y, m, d, wd, min } };
}

/** Record that a data cell has loaded. Loading one twice changes nothing. */
export function loadCell(s: ListState, key: string): ListState {
  if (!/^\d+_\d+$/.test(key)) throw new Error(`not a cell key: ${key}`);
  if (s.loaded.includes(key)) return s;
  return { ...s, loaded: [...s.loaded, key].sort() };
}

/** The data cells the current center needs: the ones a 1 km circle around it touches. */
export function neededCells(s: ListState): string[] {
  return s.center ? cellsForCircle(s.center).map(cellKey) : [];
}

/** The rows the page shows: places in loaded cells within 1 km, in an active category, in the chosen order. */
export function listOf(s: ListState, w: World): Row[] {
  if (!s.center || s.outside) return [];
  const loaded = new Set(s.loaded);
  const places: Place[] = [];
  for (const key of neededCells(s)) if (loaded.has(key)) places.push(...w.cell(key));
  return nearby(places, s.center, new Set(s.active), s.order, s.now);
}
