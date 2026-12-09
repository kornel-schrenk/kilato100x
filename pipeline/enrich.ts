// Joins Wikipedia to the OSM places: the geotagged Hungarian and English articles inside the boundary, their Wikidata ids
// and links to other languages, and the articles that OSM's own `wikidata` and `wikipedia` tags point to.
// The build calls this with a live, cached fetcher; test/unit/pipeline.test.ts calls it with recorded answers.

import { inPolygons, type Polygon } from '../src/core/geo.ts';
import { buildEntities, merge, unresolvedRefs } from './merge.ts';
import type { OsmPlace } from './osm.ts';
import { classes, geosearchBox, pageInfo, sitelinks, titleInfo, type Fetcher } from './wikipedia.ts';

export async function enrich(fetchJson: Fetcher & { stats?: { hits: number; fetched: number } }, osmPlaces: OsmPlace[], boundary: Polygon[], log: (s: string) => void = () => {}) {
  const started = Date.now();
  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
  for (const poly of boundary) for (const [lon, lat] of poly[0]) {
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat); minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
  }
  const box = { south: minLat, west: minLon, north: maxLat, east: maxLon };
  const inside = <T extends { lat: number; lon: number }>(list: T[]) => list.filter((a) => inPolygons(a, boundary));
  const skipped = new Set<string>();
  const hu = inside(await geosearchBox(fetchJson, 'hu', box, log, skipped));
  const en = inside(await geosearchBox(fetchJson, 'en', box, log, skipped));
  log(`inside the boundary: ${hu.length} Hungarian and ${en.length} English articles`);
  const huInfo = await pageInfo(fetchJson, 'hu', hu.map((a) => a.pageid));
  const enInfo = await pageInfo(fetchJson, 'en', en.map((a) => a.pageid));
  const entities = buildEntities(hu, huInfo, en, enInfo);
  const refs = unresolvedRefs(osmPlaces, entities);
  const lookedUp = await sitelinks(fetchJson, refs.qids);
  const titles = new Map<string, Record<string, string>>();
  for (const [lang, list] of refs.titles) {
    if (!/^[a-z-]{2,12}$/.test(lang)) continue;
    const info = await titleInfo(fetchJson, lang, list);
    for (const [asked, i] of info) titles.set(`${lang}:${asked}`, { ...i.links, [lang]: i.title });
  }
  const st = fetchJson.stats;
  log(`Wikipedia: ${entities.length} articles, ${refs.qids.length} Wikidata ids and ${[...refs.titles.values()].flat().length} titles looked up from OSM tags` +
    (st ? `, ${st.fetched} requests, ${st.hits} from cache` : '') + `, ${((Date.now() - started) / 1000).toFixed(0)} s`);
  const lookups = { sitelinks: lookedUp, titles };
  // The articles no OSM place takes would become places of their own: ask Wikidata what each is about, then join again
  // with that, so a murder, a disaster, an embassy or a closed factory is not a sight.
  const first = merge(osmPlaces, entities, lookups, skipped);
  const what = await classes(fetchJson, first.standalone.map((e) => e.qid).filter((q): q is string => !!q));
  const { places, stats } = merge(osmPlaces, entities, lookups, skipped, what);
  log(`joined: ${stats.byQid} by Wikidata id, ${stats.byTag} by wikipedia tag, ${stats.byName} by name, ${stats.viaLookup} via lookup, ${stats.standalone} articles with no OSM place, ${stats.notPlaces} left out by title or area and ${stats.notSights} by what Wikidata says they are`);
  return { places, stats, articles: { hu: hu.length, en: en.length, entities: entities.length } };
}
