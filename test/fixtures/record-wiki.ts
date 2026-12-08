// Records the Wikipedia answers and the OSM places for one small area around Deák tér, for test/unit/pipeline.test.ts.
// Run once, after `npm run data` has extracted Budapest: node test/fixtures/record-wiki.ts
// It asks Wikipedia about six questions, one at a time, and stores each answer in test/fixtures/wiki/ by URL hash.
import { readFileSync, writeFileSync } from 'node:fs';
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
