// The data pipeline on recorded input: the OSM places and the Wikipedia answers for a small area around Deák tér
// (test/fixtures/osm-deak.ndjson and test/fixtures/wiki/, recorded by test/fixtures/record-wiki.ts). Nothing goes online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cachedFetcher } from '../../pipeline/wikipedia.ts';
import { enrich } from '../../pipeline/enrich.ts';
import { readOsmPlaces } from '../../pipeline/osm.ts';
import { writeData } from '../../pipeline/write.ts';
import { cellKey, cellOf } from '../../src/core/geo.ts';
import { fromRecord, type CellFile, type Meta, type SearchRow } from '../../src/core/data.ts';
import { AREA, AREA_RING } from '../fixtures/area.ts';

const FIX = join(import.meta.dirname, '..', 'fixtures');
const run = async () => {
  const fetchJson = cachedFetcher(join(FIX, 'wiki'), { offline: true });
  const result = await enrich(fetchJson, readOsmPlaces(join(FIX, 'osm-deak.ndjson')), [[AREA_RING]]);
  return { ...result, fetchJson };
};

test('recorded answers only: an unrecorded question fails instead of going online', async () => {
  const fetchJson = cachedFetcher(join(FIX, 'wiki'), { offline: true });
  await assert.rejects(fetchJson('https://hu.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=0|0'), /not in the recorded answers/);
});

test('Wikipedia joins the OSM places as recorded', async () => {
  const { places, stats, articles, fetchJson } = await run();
  assert.deepEqual(articles, { hu: 58, en: 14, entities: 60 });
  assert.deepEqual(stats, { byQid: 18, byTag: 0, byName: 0, viaLookup: 17, standalone: 42 });
  assert.equal(fetchJson.stats.fetched, 0);
  assert.equal(places.length, 854);
});

test('the basilica is one sight with its Hungarian and English articles and other languages', async () => {
  const { places } = await run();
  const hits = places.filter((p) => p.wiki?.hu === 'Szent István-bazilika (Budapest)');
  assert.equal(hits.length, 1, 'one place carries the article');
  const b = hits[0];
  assert.equal(b.cat, 'sights');
  assert.equal(b.wiki?.en, "St. Stephen's Basilica");
  assert.ok(b.wiki?.other?.de, 'a German title from the language links');
  assert.equal(b.id, 'w313947864', 'joined to the OSM building, not left as an article of its own');
  assert.equal(b.name, 'Szent István-bazilika');
});

test('every place is inside the area, ids are unique, and no article is used twice', async () => {
  const { places } = await run();
  const ids = new Set<string>();
  const titles = new Set<string>();
  for (const p of places) {
    assert.ok(p.lat >= AREA.south && p.lat <= AREA.north && p.lon >= AREA.west && p.lon <= AREA.east, p.id);
    assert.ok(!ids.has(p.id), `duplicate id ${p.id}`);
    ids.add(p.id);
    for (const t of [p.wiki?.hu && `hu:${p.wiki.hu}`, p.wiki?.en && `en:${p.wiki.en}`]) {
      if (!t) continue;
      assert.ok(!titles.has(t), `article used twice: ${t}`);
      titles.add(t);
    }
  }
  const standalone = places.filter((p) => p.kind === 'notable');
  assert.equal(standalone.length, 42);
  for (const p of standalone) assert.equal(p.cat, 'sights');
});

test('written files: each place in the cell that holds it, counts that add up, a search row per named place', async () => {
  const { places } = await run();
  const out = mkdtempSync(join(tmpdir(), 'kilato-'));
  try {
    writeData(out, places, [[AREA_RING]], { osmDate: '2026-12-07T20:00:00Z', wikiDate: '2026-12-08T09:00:00Z' });
    const meta = JSON.parse(readFileSync(join(out, 'meta.json'), 'utf8')) as Meta;
    assert.equal(meta.counts.total, places.length);
    const files = readdirSync(join(out, 'cells'));
    assert.deepEqual(files.map((f) => f.replace('.json', '')).sort(), Object.keys(meta.cells).sort());
    let seen = 0;
    for (const f of files) {
      const cell = JSON.parse(readFileSync(join(out, 'cells', f), 'utf8')) as CellFile;
      for (const r of cell.places) {
        const p = fromRecord(r);
        assert.equal(cellKey(cellOf(p)), cell.cell, `${p.id} in the wrong cell`);
        seen++;
      }
    }
    assert.equal(seen, places.length);
    const search = JSON.parse(readFileSync(join(out, 'search.json'), 'utf8')) as SearchRow[];
    assert.equal(search.length, places.filter((p) => p.name).length);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('the Wikipedia step gives up at its deadline instead of waiting on', async () => {
  const fetchJson = cachedFetcher(mkdtempSync(join(tmpdir(), 'kilato-wiki-')), { deadlineMs: -1 });
  await assert.rejects(fetchJson('https://hu.wikipedia.org/w/api.php?action=query&list=geosearch&gscoord=0|0'), /giving up/);
});
