// Reads the extractor's output and turns OSM objects into Kilátó places.

import { readFileSync } from 'node:fs';
import { isShown, placeTitle, type Tags } from '../src/core/categories.ts';
import type { Place } from '../src/core/nearby.ts';

export type OsmPlace = Place & { wikidata?: string; wikipediaTag?: { lang: string; title: string } };

/** Parses a `wikipedia=lang:Title` tag. Titles keep spaces, not underscores. */
export function parseWikipediaTag(v: string | undefined): { lang: string; title: string } | undefined {
  if (!v) return undefined;
  const m = /^([a-z]{2,3}(?:-[a-z]+)*):(.+)$/.exec(v.trim()); // also zh-min-nan, roa-tara, be-tarask
  if (!m) return undefined;
  return { lang: m[1], title: m[2].replace(/_/g, ' ').trim() };
}

export function toPlace(raw: { id: string; lat: number; lon: number; tags: Tags }): OsmPlace | null {
  const c = isShown(raw.tags);
  if (!c) return null;
  const t = raw.tags;
  const name = placeTitle(t, c);
  const place: OsmPlace = { id: raw.id, lat: raw.lat, lon: raw.lon, cat: c.cat, kind: c.kind, name };
  const en = t['name:en']?.trim();
  const hu = t['name:hu']?.trim();
  if (en && en !== name) place.nameEn = en;
  if (hu && hu !== name) place.nameHu = hu;
  if (t.opening_hours?.trim()) place.hours = t.opening_hours.trim();
  const street = t['addr:street'] ?? t['addr:place'];
  if (street) place.addr = t['addr:housenumber'] ? `${street} ${t['addr:housenumber']}` : street;
  if (/^Q\d+$/.test(t.wikidata ?? '')) place.wikidata = t.wikidata;
  const wp = parseWikipediaTag(t.wikipedia);
  if (wp) place.wikipediaTag = wp;
  return place;
}

export function readOsmPlaces(file: string): OsmPlace[] {
  const out: OsmPlace[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    const p = toPlace(JSON.parse(line));
    if (p) out.push(p);
  }
  return out;
}
