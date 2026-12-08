// The weekly data build: `npm run data`.
//
//  1. Download the Hungary extract from Geofabrik (skipped when the copy in .cache is less than 6 days old).
//  2. Pull Budapest's places and boundary out of it with pipeline/extract.py (pyosmium).
//  3. Fetch the geotagged Hungarian and English Wikipedia articles inside the boundary, with their links to other languages.
//  4. Join places and articles, and write public/data: meta.json, cells/<key>.json and search.json.
//
// Flags: --out <dir> (default public/data), --skip-download, --offline (Wikipedia answers only from the cache).

import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { inPolygons, type Polygon } from '../src/core/geo.ts';
import { readOsmPlaces } from './osm.ts';
import { buildEntities, merge, unresolvedRefs } from './merge.ts';
import { cachedFetcher, geosearchBox, pageInfo, sitelinks, titleInfo } from './wikipedia.ts';
import { writeData } from './write.ts';

const ROOT = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string, def: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : def);

const CACHE = join(ROOT, '.cache');
const OUT = resolve(ROOT, opt('--out', 'public/data'));
const PBF = join(CACHE, 'hungary-latest.osm.pbf');
const PBF_META = join(CACHE, 'hungary-latest.json');
const EXTRACT_URL = 'https://download.geofabrik.de/europe/hungary-latest.osm.pbf';
const log = (s: string) => console.log(`[data] ${s}`);

async function download() {
  mkdirSync(CACHE, { recursive: true });
  const fresh = existsSync(PBF) && Date.now() - statSync(PBF).mtimeMs < 6 * 86400_000;
  if (fresh || flag('--skip-download')) {
    log(`using ${PBF}${fresh ? '' : ' (download skipped)'}`);
    if (!existsSync(PBF_META)) writeFileSync(PBF_META, JSON.stringify({ lastModified: statSync(PBF).mtime.toISOString() }));
    return;
  }
  log(`downloading ${EXTRACT_URL}`);
  const res = await fetch(EXTRACT_URL, { headers: { 'User-Agent': process.env.KILATO_UA || 'Kilato-data-builder/0.1' } });
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const tmp = PBF + '.part';
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(tmp));
  renameSync(tmp, PBF);
  const lm = res.headers.get('last-modified');
  writeFileSync(PBF_META, JSON.stringify({ lastModified: lm ? new Date(lm).toISOString() : new Date().toISOString() }));
  log(`downloaded ${(statSync(PBF).size / 1e6).toFixed(0)} MB`);
}

function extract() {
  if (flag("--skip-extract") && existsSync(join(CACHE, "build", "osm-places.ndjson"))) { log("extract skipped"); return; }
  const venvPy = join(ROOT, '.venv', 'bin', 'python');
  const py = process.env.PYTHON || (existsSync(venvPy) ? venvPy : 'python3');
  log(`extracting with ${py}`);
  execFileSync(py, [join(ROOT, 'pipeline', 'extract.py'), PBF, join(CACHE, 'build')], { stdio: 'inherit' });
}

function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return `${t.getUTCFullYear()}-W${String(Math.ceil(((t.getTime() - y0.getTime()) / 86400_000 + 1) / 7)).padStart(2, '0')}`;
}

async function main() {
  const started = Date.now();
  await download();
  extract();
  const osmPlaces = readOsmPlaces(join(CACHE, 'build', 'osm-places.ndjson'));
  const boundaryFile = JSON.parse(readFileSync(join(CACHE, 'build', 'boundary.json'), 'utf8')) as { polygons: Polygon[] };
  const boundary = boundaryFile.polygons;
  log(`${osmPlaces.length} OSM places shown`);

  // Wikipedia, inside the boundary's box, then cut to the boundary.
  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
  for (const poly of boundary) for (const [lon, lat] of poly[0]) {
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat); minLon = Math.min(minLon, lon); maxLon = Math.max(maxLon, lon);
  }
  const box = { south: minLat, west: minLon, north: maxLat, east: maxLon };
  const fetchJson = cachedFetcher(join(CACHE, 'wiki', isoWeek(new Date())), { offline: flag('--offline'), log });
  const wikiStarted = Date.now();
  const inside = <T extends { lat: number; lon: number }>(list: T[]) => list.filter((a) => inPolygons(a, boundary));
  const hu = inside(await geosearchBox(fetchJson, 'hu', box, log));
  const en = inside(await geosearchBox(fetchJson, 'en', box, log));
  log(`inside Budapest: ${hu.length} Hungarian and ${en.length} English articles`);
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
  log(`Wikipedia: ${entities.length} articles, ${refs.qids.length} Wikidata ids and ${[...refs.titles.values()].flat().length} titles looked up from OSM tags, ` +
    `${fetchJson.stats.fetched} requests, ${fetchJson.stats.hits} from cache, ${((Date.now() - wikiStarted) / 1000).toFixed(0)} s`);

  const { places, stats } = merge(osmPlaces, entities, { sitelinks: lookedUp, titles });
  log(`joined: ${stats.byQid} by Wikidata id, ${stats.byTag} by wikipedia tag, ${stats.byName} by name, ${stats.viaLookup} via lookup, ${stats.standalone} articles with no OSM place`);

  const pbfMeta = JSON.parse(readFileSync(PBF_META, 'utf8')) as { lastModified: string };
  const result = writeData(OUT, places, boundary, { osmDate: pbfMeta.lastModified, wikiDate: new Date(wikiStarted).toISOString() });
  log(`wrote ${places.length} places in ${result.cells} cells to ${OUT}: ${(result.bytes / 1e6).toFixed(1)} MB, ${(result.gzBytes / 1e6).toFixed(1)} MB gzipped; ` +
    `largest cell ${result.largestCell.key} ${(result.largestCell.gz / 1024).toFixed(0)} KB gzipped; search index ${(result.searchGzBytes / 1024).toFixed(0)} KB gzipped`);
  log(`done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

main().catch((e) => {
  console.error(`[data] failed: ${e instanceof Error ? e.stack : e}`);
  process.exit(1);
});
