// Records the Wikipedia answers and the OSM places for one small area around Deák tér, for test/unit/pipeline.test.ts.
// Run once, after `npm run data` has extracted Budapest: node test/fixtures/record-wiki.ts
// It asks Wikipedia and Wikidata about thirteen questions, one at a time, and stores each answer in test/fixtures/wiki/
// by URL hash. Wikidata's claims answers carry every claim of an item (about 600 KB for 50 items); the pipeline reads
// only "instance of" (P31) and "subclass of" (P279), so the stored answers keep only those two.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cachedFetcher } from '../../pipeline/wikipedia.ts';
import { enrich } from '../../pipeline/enrich.ts';
import { readOsmPlaces } from '../../pipeline/osm.ts';
import { AREA, AREA_RING } from './area.ts';

const lines = readFileSync('.cache/build/osm-places.ndjson', 'utf8').split('\n').filter((l) => {
  if (!l) return false;
  const o = JSON.parse(l) as { lat: number; lon: number };
  return o.lat >= AREA.south && o.lat <= AREA.north && o.lon >= AREA.west && o.lon <= AREA.east;
});
writeFileSync('test/fixtures/osm-deak.ndjson', lines.join('\n') + '\n');
const fetchJson = cachedFetcher('test/fixtures/wiki', { log: (s) => console.log(s) });
const { places, stats } = await enrich(fetchJson, readOsmPlaces('test/fixtures/osm-deak.ndjson'), [[AREA_RING]], (s) => console.log(s));
console.log(`${lines.length} OSM lines, ${places.length} places`, stats, fetchJson.stats);
for (const f of readdirSync('test/fixtures/wiki')) {
  const path = `test/fixtures/wiki/${f}`;
  const json = JSON.parse(readFileSync(path, 'utf8')) as { entities?: Record<string, { claims?: Record<string, unknown> }> };
  if (!json.entities) continue;
  let trimmed = false;
  for (const ent of Object.values(json.entities)) {
    if (!ent.claims) continue;
    const keep: Record<string, unknown> = {};
    for (const p of ['P31', 'P279']) if (ent.claims[p]) keep[p] = ent.claims[p];
    if (Object.keys(keep).length !== Object.keys(ent.claims).length) { ent.claims = keep; trimmed = true; }
  }
  if (trimmed) writeFileSync(path, JSON.stringify(json));
}
