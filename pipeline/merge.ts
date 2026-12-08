// Joins OpenStreetMap places with Wikipedia articles.
//
// An article and a place are the same thing when the place's `wikidata` tag names the article's item, when its
// `wikipedia` tag names the article, or, failing both, when the place's name equals the article title within 200 m.
// Articles that match no place become places of their own: notable places with a Wikipedia article, unless the article
// is about something that is not a place to look at (see notAPlace).

import { distanceM } from '../src/core/geo.ts';
import type { Place, WikiRef } from '../src/core/nearby.ts';
import type { Article, PageInfo } from './wikipedia.ts';
import type { OsmPlace } from './osm.ts';

export type Entity = { key: string; qid?: string; lat: number; lon: number; titles: Record<string, string>; used: boolean; types?: string[] };

export function buildEntities(hu: Article[], huInfo: Map<number, PageInfo>, en: Article[], enInfo: Map<number, PageInfo>): Entity[] {
  const byKey = new Map<string, Entity>();
  for (const a of hu) {
    const info = huInfo.get(a.pageid);
    const key = info?.qid ?? `hu:${a.title}`;
    if (byKey.has(key)) continue;
    byKey.set(key, { key, qid: info?.qid, lat: a.lat, lon: a.lon, titles: { ...(info?.links ?? {}), hu: a.title }, used: false, types: a.type ? [a.type] : [] });
  }
  for (const a of en) {
    const info = enInfo.get(a.pageid);
    const key = info?.qid ?? `en:${a.title}`;
    const known = byKey.get(key);
    if (known) {
      known.titles.en = a.title;
      if (a.type) (known.types ??= []).push(a.type);
      for (const [l, t] of Object.entries(info?.links ?? {})) known.titles[l] ??= t;
      continue;
    }
    byKey.set(key, { key, qid: info?.qid, lat: a.lat, lon: a.lon, titles: { ...(info?.links ?? {}), en: a.title }, used: false, types: a.type ? [a.type] : [] });
  }
  return [...byKey.values()];
}

/** Lower case, no punctuation, no disambiguation in brackets: "Szent István-bazilika (Budapest)" -> "szent istván bazilika". */
export function normalizeName(s: string): string {
  return s.replace(/\s*\([^)]*\)\s*$/, '').toLowerCase().replace(/[-–—_.,;:'"„”’!?]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function toWikiRef(titles: Record<string, string>): WikiRef | undefined {
  const ref: WikiRef = {};
  if (titles.hu) ref.hu = titles.hu;
  if (titles.en) ref.en = titles.en;
  const other: Record<string, string> = {};
  for (const [l, t] of Object.entries(titles)) if (l !== 'hu' && l !== 'en') other[l] = t;
  if (Object.keys(other).length) ref.other = other;
  return Object.keys(ref).length ? ref : undefined;
}

export type MergeStats = { byQid: number; byTag: number; byName: number; viaLookup: number; standalone: number; notPlaces: number };

// What an article that matches no OSM place must not be, to become a place of its own. The goal counts a church with an
// article, not a bus stop; the first judge found stations, streets, districts, companies and events leading the sights.
// Wikipedia's coordinate types: a stop or station, a school or university, an event.
const NOT_PLACE_TYPES = new Set(['rail', 'edu', 'event']);
// Hungarian titles, lower case, without a bracketed part: the last word names a street, a stop, a depot, a district, a
// company form, an association or an event; a ring road written as one word (Nagykörút); or the title names a company,
// a publisher, a line or a network.
const NOT_PLACE_HU = /(^| )(utca|út|útja|körút|rakpart|sor|köz|fasor|megállóhely|metróállomás|vasútállomás|hév-állomás|autóbusz-állomás|autóbusz-pályaudvar|kocsiszín|járműtelep|kerülete|választókerület|rt\.|zrt\.|nyrt\.|kft\.|szövetség|társaság|egyesület|alapítvány|ostroma|robbantás|merénylet)$|körút$|vállalat|kiadó|villamosvonal|buszvonal|hálózata$/;
// English titles, lower case: the same subjects, also when the bracket says them ("Deák Ferenc tér (Budapest Metro)").
const NOT_PLACE_EN = /( street| road| avenue| boulevard| station| stop| line| district| constituency| company| ltd\.?| network)$|^district |district of budapest|budapest metro|railway station/;

/** Why an article with no OSM place is not a place to look at, or null when it may stay. */
export function notAPlace(e: Pick<Entity, 'titles' | 'types'>, skipped: ReadonlySet<string> = new Set()): string | null {
  const t = (e.types ?? []).find((x) => NOT_PLACE_TYPES.has(x));
  if (t) return `type ${t}`;
  for (const [l, title] of Object.entries(e.titles)) {
    if (skipped.has(`${l}:${title}`)) return `an area in ${l}`;
    const full = title.toLowerCase();
    const bare = full.replace(/\s*\([^)]*\)\s*$/, '');
    if (l === 'hu' && NOT_PLACE_HU.test(bare)) return `title ${title}`;
    if (l === 'en' && (NOT_PLACE_EN.test(bare) || NOT_PLACE_EN.test(full))) return `title ${title}`;
  }
  return null;
}

export type Lookups = {
  sitelinks: Map<string, Record<string, string>>; // qid -> titles
  titles: Map<string, Record<string, string>>; // "lang:Title" -> titles
};

/** Which Wikidata ids and Wikipedia titles from OSM tags no geotagged article covers, to look up separately. */
export function unresolvedRefs(places: OsmPlace[], entities: Entity[]): { qids: string[]; titles: Map<string, string[]> } {
  const qids = new Set(entities.map((e) => e.qid).filter(Boolean) as string[]);
  const titleKeys = new Set<string>();
  for (const e of entities) for (const [l, t] of Object.entries(e.titles)) titleKeys.add(`${l}:${t}`);
  const needQ = new Set<string>();
  const needT = new Map<string, Set<string>>();
  for (const p of places) {
    if (p.wikidata) { if (!qids.has(p.wikidata)) needQ.add(p.wikidata); continue; }
    const wt = p.wikipediaTag;
    if (wt && !titleKeys.has(`${wt.lang}:${wt.title}`)) {
      if (!needT.has(wt.lang)) needT.set(wt.lang, new Set());
      needT.get(wt.lang)!.add(wt.title);
    }
  }
  return { qids: [...needQ].sort(), titles: new Map([...needT].map(([l, s]) => [l, [...s].sort()])) };
}

export function merge(places: OsmPlace[], entities: Entity[], lookups: Lookups, skipped: ReadonlySet<string> = new Set()): { places: Place[]; stats: MergeStats } {
  const stats: MergeStats = { byQid: 0, byTag: 0, byName: 0, viaLookup: 0, standalone: 0, notPlaces: 0 };
  const byQid = new Map<string, Entity>();
  const byTitle = new Map<string, Entity>();
  for (const e of entities) {
    if (e.qid) byQid.set(e.qid, e);
    for (const [l, t] of Object.entries(e.titles)) if (!byTitle.has(`${l}:${t}`)) byTitle.set(`${l}:${t}`, e);
  }
  // A coarse grid of entities for the name match.
  const grid = new Map<string, Entity[]>();
  const gk = (lat: number, lon: number) => `${Math.floor(lat * 200)}_${Math.floor(lon * 150)}`; // ~550 m by ~700 m
  for (const e of entities) {
    const k = gk(e.lat, e.lon);
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k)!.push(e);
  }
  const near = (p: Place) => {
    const out: Entity[] = [];
    const y = Math.floor(p.lat * 200), x = Math.floor(p.lon * 150);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) out.push(...(grid.get(`${y + dy}_${x + dx}`) ?? []));
    return out;
  };

  const out: Place[] = [];
  for (const p of places) {
    let e: Entity | undefined;
    let titles: Record<string, string> | undefined;
    if (p.wikidata && byQid.has(p.wikidata)) { e = byQid.get(p.wikidata); stats.byQid++; }
    else if (p.wikipediaTag && byTitle.has(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`)) { e = byTitle.get(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`); stats.byTag++; }
    else if (p.wikidata && lookups.sitelinks.has(p.wikidata)) { titles = lookups.sitelinks.get(p.wikidata); stats.viaLookup++; }
    else if (p.wikipediaTag && lookups.titles.has(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`)) { titles = lookups.titles.get(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`); stats.viaLookup++; }
    else if (p.name && (p.cat === 'sights' || p.cat === 'culture' || p.cat === 'stay')) {
      const n = normalizeName(p.name);
      const ne = p.nameEn ? normalizeName(p.nameEn) : '';
      e = near(p).find((c) => distanceM(p, c) <= 200 && ((c.titles.hu && normalizeName(c.titles.hu) === n) || (ne && c.titles.en && normalizeName(c.titles.en) === ne)));
      if (e) stats.byName++;
    }
    if (e) { e.used = true; titles = e.titles; }
    const { wikidata: _q, wikipediaTag: _w, ...plain } = p;
    const wiki = titles ? toWikiRef(titles) : undefined;
    out.push(wiki ? { ...plain, wiki } : plain);
  }
  for (const e of entities) {
    if (e.used) continue;
    const wiki = toWikiRef(e.titles);
    if (!wiki || !(wiki.hu || wiki.en)) continue;
    if (notAPlace(e, skipped)) { stats.notPlaces++; continue; }
    const name = (wiki.hu ?? wiki.en)!.replace(/\s*\([^)]*\)\s*$/, '');
    const place: Place = { id: e.qid ? `q${e.qid.slice(1)}` : `a${hashKey(e.key)}`, lat: e.lat, lon: e.lon, cat: 'sights', kind: 'notable', name, wiki };
    if (wiki.hu && wiki.en) {
      const en = wiki.en.replace(/\s*\([^)]*\)\s*$/, '');
      if (en !== name) place.nameEn = en;
    }
    out.push(place);
    stats.standalone++;
  }
  return { places: out, stats };
}

function hashKey(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
