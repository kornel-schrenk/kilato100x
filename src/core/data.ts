// The format of the files the weekly build writes and the page reads. Short keys keep the cells small on mobile data.

import type { Category } from './categories.ts';
import type { Place, WikiRef } from './nearby.ts';
import type { Polygon } from './geo.ts';

export const DATA_VERSION = 1;

/** One place in a cell file. */
export type PlaceRecord = {
  i: string; // id: n123 (OSM node), w123 (way), r123 (relation), q123 (Wikidata item with no OSM place), a… (article with no item)
  y: number; // latitude, 5 decimals
  x: number; // longitude, 5 decimals
  c: Category;
  k: string; // kind, such as "cafe"
  n?: string; // name as OSM has it (absent for unnamed basics)
  ne?: string; // name:en when it differs
  nh?: string; // name:hu when it differs
  h?: string; // opening_hours, raw
  a?: string; // street address
  w?: { hu?: string; en?: string; o?: Record<string, string> }; // Wikipedia titles
};

export type CellFile = { v: number; cell: string; places: PlaceRecord[] };

export type Meta = {
  v: number;
  built: string; // ISO time the data was built
  osmDate: string; // ISO time of the OpenStreetMap extract
  wikiDate: string; // ISO time the Wikipedia answers were fetched
  counts: Record<Category, number> & { total: number; articles: number };
  boundary: Polygon[]; // Budapest, simplified, [lon, lat] rings
  cells: Record<string, number>; // cell key -> number of places, for every cell that has a file
  searchGz?: number; // gzipped bytes of search.json, said before the name search downloads it
};

/** Search index: one row per named place, [name, other name or "", category, lat, lon]. */
export type SearchRow = [string, string, Category, number, number, string];

const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

export function toRecord(p: Place): PlaceRecord {
  const r: PlaceRecord = { i: p.id, y: round5(p.lat), x: round5(p.lon), c: p.cat, k: p.kind };
  if (p.name) r.n = p.name;
  if (p.nameEn) r.ne = p.nameEn;
  if (p.nameHu) r.nh = p.nameHu;
  if (p.hours) r.h = p.hours;
  if (p.addr) r.a = p.addr;
  if (p.wiki) {
    const w: NonNullable<PlaceRecord['w']> = {};
    if (p.wiki.hu) w.hu = p.wiki.hu;
    if (p.wiki.en) w.en = p.wiki.en;
    if (p.wiki.other) w.o = p.wiki.other;
    r.w = w;
  }
  return r;
}

export function fromRecord(r: PlaceRecord): Place {
  const p: Place = { id: r.i, lat: r.y, lon: r.x, cat: r.c, kind: r.k, name: r.n ?? null };
  if (r.ne) p.nameEn = r.ne;
  if (r.nh) p.nameHu = r.nh;
  if (r.h) p.hours = r.h;
  if (r.a) p.addr = r.a;
  if (r.w) {
    const w: WikiRef = {};
    if (r.w.hu) w.hu = r.w.hu;
    if (r.w.en) w.en = r.w.en;
    if (r.w.o) w.other = r.w.o;
    p.wiki = w;
  }
  return p;
}
