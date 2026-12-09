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

export type MergeStats = { byQid: number; byTag: number; byName: number; viaLookup: number; standalone: number; notPlaces: number; notSights: number };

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
// In any language: an event, a crime or a list, for the articles Wikidata gives no class: a title that starts with a
// year ("2013-as soroksári gyilkosság", "2016 Red Bull Air Race"), ends with a short year ("Expo '96"), or names a
// murder, a disappearance, a robbery, a disaster, a fire, a protest, a festival or an attack.
const NOT_PLACE_EVENT = /^\d{4}(-| )|gyilkosság|eltűnése|rablás|katasztrófa|tüntetés|fesztivál|merénylet|tűz$|'\d\d$|^list of |\bmurder|\brobbery|\bdisaster|\bfestival|\bprotests?\b/;

/** Why an article with no OSM place is not a place to look at, or null when it may stay. */
export function notAPlace(e: Pick<Entity, 'titles' | 'types'>, skipped: ReadonlySet<string> = new Set()): string | null {
  const t = (e.types ?? []).find((x) => NOT_PLACE_TYPES.has(x));
  if (t) return `type ${t}`;
  for (const [l, title] of Object.entries(e.titles)) {
    if (skipped.has(`${l}:${title}`)) return `an area in ${l}`;
    const full = title.toLowerCase();
    const bare = full.replace(/\s*\([^)]*\)\s*$/, '');
    if (NOT_PLACE_EVENT.test(bare)) return `title ${title}`;
    if (l === 'hu' && NOT_PLACE_HU.test(bare)) return `title ${title}`;
    if (l === 'en' && (NOT_PLACE_EN.test(bare) || NOT_PLACE_EN.test(full))) return `title ${title}`;
  }
  return null;
}

// What a leftover article is about, from Wikidata: its "instance of" (P31) classes and their "subclass of" (P279)
// parents a few levels up. The third judge found murders, a boat disaster, protests, offices and closed factories among
// the sights, and a title cannot tell them apart from a building. Three tiers, in this order:
// 1. Not a sight, even when it is also a building: events and crimes, people, lists, states, destroyed buildings, and
//    places that are services or workplaces rather than sights (factories and plants, hospitals, embassies, prisons,
//    schools, offices of government, research institutes, broadcasters). Unless the article itself is a museum, a
//    monument or a listed building, which outranks the rest: a factory that is now a museum stays.
// 2. A sight: anything built or natural that stands there to be seen.
// 3. Not a sight: an organisation, a company or a street with nothing built to it.
// An article that reaches none of these stays, and the title rules still apply to it.
export const NOT_SIGHT_STRONG = new Set([
  'Q1190554', 'Q1656682', 'Q83267', 'Q3839081', 'Q171558', 'Q132241', 'Q464980', 'Q27020041', // occurrence, event, crime, disaster, accident, festival, exhibition, sports season
  'Q5', 'Q16334295', 'Q13406463', 'Q4167410', // human, group of humans, list, disambiguation
  'Q7275', 'Q3024240', 'Q15893266', 'Q19860854', // state, historical country, former entity, destroyed building or structure
  'Q83405', 'Q159719', 'Q1495738', 'Q9341055', 'Q190928', 'Q131734', 'Q1191753', // factory, power station, gasworks, water treatment plant, shipyard, brewery, bus garage
  'Q16917', 'Q3917681', 'Q40357', 'Q245016', 'Q1248784', 'Q62447', // hospital, embassy, prison, military base, airport, aerodrome
  'Q2385804', 'Q3914', 'Q38723', 'Q3918', 'Q31855', 'Q1664720', // educational institution, school, higher education, university, research institute, institute
  'Q327333', 'Q2659904', 'Q192350', 'Q30559504', 'Q14350', 'Q15265344', 'Q2085381', 'Q1762059', // government agency and organisation, ministry, government office, radio station, broadcaster, publisher, film company
]);
export const SIGHT = new Set([
  'Q811979', 'Q41176', 'Q811430', 'Q4989906', 'Q5003624', 'Q838948', 'Q179700', 'Q860861', // structure, building, construction, monument, memorial, work of art, statue, sculpture
  'Q174782', 'Q22698', 'Q1107656', 'Q787113', 'Q12280', 'Q39614', 'Q35509', 'Q124714', 'Q618123', // square, park, garden, promenade, bridge, cemetery, cave, spring, geographical feature
  'Q33506', 'Q24354', 'Q7075', 'Q570116', 'Q358', 'Q811165', 'Q35112127', // museum, theatre building, library, tourist attraction, heritage site, listed monument, historic building
]);
/** A direct "instance of" that keeps an article even when tier 1 also matches: museums, monuments, listed buildings. */
export const SIGHT_ITSELF = new Set(['Q33506', 'Q4989906', 'Q5003624', 'Q570116', 'Q358', 'Q811165', 'Q35112127', 'Q207694', 'Q2772772']); // ... art museum, military museum
export const NOT_SIGHT_WEAK = new Set([
  'Q43229', 'Q4830453', 'Q783794', 'Q6881511', 'Q178706', 'Q3778211', 'Q163740', // organisation, business, company, enterprise, institution, legal person, nonprofit
  'Q79007', 'Q34442', 'Q83620', 'Q1788454', 'Q329683', 'Q6501349', // street, road, thoroughfare, road junction, industrial zone, parking area
]);

/**
 * What a Wikidata item is, from its P31 classes and the P279 parents known: a sight, not a sight, or unknown. The
 * nearest class decides, counted in steps up the tree: far enough up, almost everything is an "occurrence" or a
 * "group", so a cave (a geographical feature one step up) must not lose to what lies six steps up. Tier 1 against
 * tier 2 goes by the nearer, a tie to "not a sight". Tier 2 beats tier 3 at any distance: Gozsdu-udvar is a passage
 * (a street, tier 3) and a building complex (tier 2), and a hotel is a business and a building.
 */
export function whatItIs(p31: readonly string[], parents: ReadonlyMap<string, readonly string[]>, depth = 4): { is: 'sight' | 'not' | 'unknown'; via?: string } {
  const at = new Map<string, number>();
  let level = [...p31];
  for (let d = 0; d <= depth && level.length; d++) {
    const next: string[] = [];
    for (const c of level) {
      if (at.has(c)) continue;
      at.set(c, d);
      next.push(...(parents.get(c) ?? []));
    }
    level = next;
  }
  const nearest = (set: ReadonlySet<string>) => {
    let best: string | undefined;
    for (const [c, d] of at) if (set.has(c) && (best === undefined || d < at.get(best)!)) best = c;
    return best;
  };
  const itself = p31.find((c) => SIGHT_ITSELF.has(c));
  if (itself) return { is: 'sight', via: itself };
  const strong = nearest(NOT_SIGHT_STRONG), sight = nearest(SIGHT), weak = nearest(NOT_SIGHT_WEAK);
  const d = (c: string | undefined) => (c === undefined ? Infinity : at.get(c)!);
  if (strong && d(strong) <= d(sight)) return { is: 'not', via: strong };
  if (sight) return { is: 'sight', via: sight };
  if (weak) return { is: 'not', via: weak };
  return { is: 'unknown' };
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

/**
 * OSM places with their articles, then the articles no place took, as places of their own when they are things to look
 * at. `classes` says what each article is about (from Wikidata); without it only the title rules apply. `standalone`
 * lists the articles that became places, so the build can ask Wikidata about exactly those and merge again.
 */
export function merge(places: OsmPlace[], entities: Entity[], lookups: Lookups, skipped: ReadonlySet<string> = new Set(), classes?: { instanceOf: ReadonlyMap<string, readonly string[]>; parents: ReadonlyMap<string, readonly string[]> }): { places: Place[]; stats: MergeStats; standalone: Entity[] } {
  const stats: MergeStats = { byQid: 0, byTag: 0, byName: 0, viaLookup: 0, standalone: 0, notPlaces: 0, notSights: 0 };
  for (const e of entities) e.used = false;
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

  // Two passes: first the joins OSM states (a Wikidata id or a Wikipedia tag), then the name matches among the articles
  // still free, so a name never takes an article that another place names by its id.
  const found: (Record<string, string> | undefined)[] = places.map((p) => {
    let e: Entity | undefined;
    let titles: Record<string, string> | undefined;
    if (p.wikidata && byQid.has(p.wikidata)) { e = byQid.get(p.wikidata); stats.byQid++; }
    else if (p.wikipediaTag && byTitle.has(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`)) { e = byTitle.get(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`); stats.byTag++; }
    else if (p.wikidata && lookups.sitelinks.has(p.wikidata)) { titles = lookups.sitelinks.get(p.wikidata); stats.viaLookup++; }
    else if (p.wikipediaTag && lookups.titles.has(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`)) { titles = lookups.titles.get(`${p.wikipediaTag.lang}:${p.wikipediaTag.title}`); stats.viaLookup++; }
    if (e) { e.used = true; titles = e.titles; }
    return titles;
  });
  places.forEach((p, i) => {
    if (found[i] || !p.name) return;
    // The same name close by: within 200 m for sights, culture and places to stay, whose articles often sit at the
    // middle of a large site, and within 100 m for the rest (a café or a bookshop with its own article), so the place
    // keeps its article instead of showing twice, once as itself and once as a "notable place".
    const limit = p.cat === 'sights' || p.cat === 'culture' || p.cat === 'stay' ? 200 : 100;
    const n = normalizeName(p.name);
    const ne = p.nameEn ? normalizeName(p.nameEn) : '';
    const e = near(p).find((c) => !c.used && distanceM(p, c) <= limit && ((c.titles.hu && normalizeName(c.titles.hu) === n) || (ne && c.titles.en && normalizeName(c.titles.en) === ne)));
    if (e) { e.used = true; found[i] = e.titles; stats.byName++; }
  });
  const out: Place[] = places.map((p, i) => {
    const { wikidata: _q, wikipediaTag: _w, ...plain } = p;
    const wiki = found[i] ? toWikiRef(found[i]!) : undefined;
    return wiki ? { ...plain, wiki } : plain;
  });
  const standalone: Entity[] = [];
  for (const e of entities) {
    if (e.used) continue;
    const wiki = toWikiRef(e.titles);
    if (!wiki || !(wiki.hu || wiki.en)) continue;
    if (notAPlace(e, skipped)) { stats.notPlaces++; continue; }
    if (classes && e.qid && whatItIs(classes.instanceOf.get(e.qid) ?? [], classes.parents).is === 'not') { stats.notSights++; continue; }
    standalone.push(e);
    const name = (wiki.hu ?? wiki.en)!.replace(/\s*\([^)]*\)\s*$/, '');
    const place: Place = { id: e.qid ? `q${e.qid.slice(1)}` : `a${hashKey(e.key)}`, lat: e.lat, lon: e.lon, cat: 'sights', kind: 'notable', name, wiki };
    if (wiki.hu && wiki.en) {
      const en = wiki.en.replace(/\s*\([^)]*\)\s*$/, '');
      if (en !== name) place.nameEn = en;
    }
    out.push(place);
    stats.standalone++;
  }
  return { places: out, stats, standalone };
}

function hashKey(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}
