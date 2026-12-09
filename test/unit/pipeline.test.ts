// The data pipeline on recorded input: the OSM places and the Wikipedia answers for a small area around Deák tér
// (test/fixtures/osm-deak.ndjson and test/fixtures/wiki/, recorded by test/fixtures/record-wiki.ts). Nothing goes online.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { cachedFetcher, classes, geosearchBox, pageInfo, sitelinks, titleInfo } from '../../pipeline/wikipedia.ts';
import { enrich } from '../../pipeline/enrich.ts';
import { merge, notAPlace, whatItIs, type Entity } from '../../pipeline/merge.ts';
import { parseWikipediaTag, readOsmPlaces, toPlace, type OsmPlace } from '../../pipeline/osm.ts';
import { simplifyRing, writeData } from '../../pipeline/write.ts';
import { cellKey, cellOf } from '../../src/core/geo.ts';
import { fromRecord, toRecord, type CellFile, type Meta, type SearchRow } from '../../src/core/data.ts';
import type { Place } from '../../src/core/nearby.ts';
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
  // 21 recorded articles are left out by their titles: 4 stops, a school, 10 streets and passages, 2 publishers,
  // 2 associations, the tram network, a bombing and a constituency (listed in the test of notAPlace below). 4 more by
  // what Wikidata says they are: MOKÉP (a film distributor), the Madách Színház of 1940-1944 (a theatre company), the
  // Budapesti Közlekedési Központ (a transport company) and the Pénzügyminisztérium (a ministry). 17 stay as places:
  // squares, palaces, a monument, the main post office, Gozsdu-udvar and others.
  assert.deepEqual(stats, { byQid: 18, byTag: 0, byName: 0, viaLookup: 17, standalone: 17, notPlaces: 21, notSights: 4 });
  assert.equal(fetchJson.stats.fetched, 0);
  assert.equal(places.length, 829);
  const notable = new Set(places.filter((p) => p.kind === 'notable').map((p) => p.name));
  for (const gone of ['MOKÉP', 'Madách Színház', 'Budapesti Közlekedési Központ', 'Pénzügyminisztérium']) assert.ok(!notable.has(gone), `${gone} is not a sight`);
  for (const kept of ['Gozsdu-udvar', 'Vörösmarty tér', 'József nádor emlékmű', 'Anker-palota']) assert.ok(notable.has(kept), `${kept} stays`);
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
  assert.equal(standalone.length, 17);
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

// The steps one at a time, on small hand-made inputs. Each answers planted defects the recorded run did not notice.

const fakeFetcher = (answer: (u: URL) => unknown) => {
  const asked: URL[] = [];
  const fn = async (url: string) => { const u = new URL(url); asked.push(u); return answer(u); };
  return Object.assign(fn, { asked });
};

test('a place survives the trip to a cell file and back, with nothing added', () => {
  const full: Place = {
    id: 'n1', lat: 47.4979123, lon: 19.0540456, cat: 'food', kind: 'cafe', name: 'Fekete', nameEn: 'Black', nameHu: 'Fekete kávé',
    hours: 'Mo-Fr 08:00-18:00', addr: 'Király utca 1', wiki: { hu: 'Fekete (kávézó)', en: 'Fekete (café)', other: { de: 'Fekete' } },
  };
  assert.deepEqual(toRecord(full), {
    i: 'n1', y: 47.49791, x: 19.05405, c: 'food', k: 'cafe', n: 'Fekete', ne: 'Black', nh: 'Fekete kávé', h: 'Mo-Fr 08:00-18:00',
    a: 'Király utca 1', w: { hu: 'Fekete (kávézó)', en: 'Fekete (café)', o: { de: 'Fekete' } },
  });
  assert.deepEqual(fromRecord(toRecord(full)), { ...full, lat: 47.49791, lon: 19.05405 });
  const bare: Place = { id: 'n2', lat: 47.5, lon: 19.05, cat: 'basics', kind: 'toilets', name: null };
  assert.deepEqual(toRecord(bare), { i: 'n2', y: 47.5, x: 19.05, c: 'basics', k: 'toilets' });
  assert.deepEqual(fromRecord(toRecord(bare)), bare);
  const huOnly: Place = { ...bare, id: 'n3', name: 'Kút', wiki: { hu: 'Kút' } };
  assert.deepEqual(toRecord(huOnly).w, { hu: 'Kút' });
  assert.deepEqual(fromRecord(toRecord(huOnly)), huOnly);
  const enOnly: Place = { ...bare, id: 'n4', name: 'Well', wiki: { en: 'Well' } };
  assert.deepEqual(fromRecord(toRecord(enOnly)), enOnly);
});

test('the boundary ring: short rings untouched, straight runs dropped, corners and spikes past the tolerance kept', () => {
  const short = [[19.0000001, 47.0000001], [19.1, 47], [19.1, 47.1], [19.0000001, 47.0000001]];
  assert.equal(simplifyRing(short, 0.01), short);
  // A 0.1 degree square with a point in the middle of every edge, and one spike on the south edge.
  const ring = [[19, 47], [19.02, 47.004], [19.05, 47], [19.1, 47], [19.1, 47.05], [19.1, 47.1], [19.05, 47.1], [19, 47.1], [19, 47.05], [19, 47]];
  // The spike sits 0.004 off its edge: kept at a tolerance of 0.003, dropped at 0.01. Once the spike is kept, the
  // midpoint [19.05, 47] lies 0.0025 off the slanted run from the spike to the corner, so it goes at 0.003 too.
  assert.deepEqual(simplifyRing(ring, 0.003), [[19, 47], [19.02, 47.004], [19.1, 47], [19.1, 47.1], [19, 47.1], [19, 47]]);
  assert.deepEqual(simplifyRing(ring, 0.01), [[19, 47], [19.1, 47], [19.1, 47.1], [19, 47.1], [19, 47]]);
  // Kept points are rounded to 5 decimals, about a metre.
  const fine = [[19.000001, 47.000001], [19.1000049, 47], [19.1, 47.05], [19.1, 47.1000051], [19, 47.1], [19.000001, 47.000001]];
  assert.deepEqual(simplifyRing(fine, 0.001), [[19, 47], [19.1, 47], [19.1, 47.10001], [19, 47.1], [19, 47]]);
  // A ring that would fall under four points is kept as it was.
  const thin = [[19, 47], [19.05, 47.0001], [19.1, 47], [19.05, 46.9999], [19, 47]];
  assert.equal(simplifyRing(thin, 0.01), thin);
});

test('written files: a fresh folder is made, old cells go, sizes add up, search rows carry rounded positions', () => {
  const out = join(mkdtempSync(join(tmpdir(), 'kilato-')), 'new', 'data');
  try {
    const a: Place = { id: 'n1', lat: 47.4979123, lon: 19.0540456, cat: 'food', kind: 'cafe', name: 'Fekete', nameEn: 'Black' };
    const b: Place = { id: 'n2', lat: 47.5101, lon: 19.0566, cat: 'basics', kind: 'toilets', name: null };
    const first = writeData(out, [a, b], [[AREA_RING]], { osmDate: 'x', wikiDate: 'y', built: 'z' });
    assert.equal(first.cells, 2);
    const files = readdirSync(join(out, 'cells'));
    const sizes = files.map((f) => readFileSync(join(out, 'cells', f)));
    assert.equal(first.bytes, sizes.reduce((s, buf) => s + buf.length, 0));
    assert.equal(first.gzBytes, sizes.reduce((s, buf) => s + gzipSync(buf.toString()).length, 0));
    const big = Math.max(...sizes.map((buf) => gzipSync(buf.toString()).length));
    assert.equal(first.largestCell.gz, big);
    assert.ok(first.largestCell.key && first.largestCell.bytes > 0);
    const search = JSON.parse(readFileSync(join(out, 'search.json'), 'utf8')) as SearchRow[];
    assert.deepEqual(search, [['Fekete', 'Black', 'food', 47.49791, 19.05405, 'n1']]);
    const meta = JSON.parse(readFileSync(join(out, 'meta.json'), 'utf8')) as Meta;
    assert.equal(meta.counts.food, 1);
    assert.equal(meta.counts.basics, 1);
    assert.equal(meta.counts.articles, 0);
    assert.equal(meta.searchGz, gzipSync(readFileSync(join(out, 'search.json'), 'utf8')).length, 'the name index size, said before it downloads');
    // The second week has only the second place: the first place's cell file must not linger.
    writeData(out, [b], [[AREA_RING]], { osmDate: 'x', wikiDate: 'y', built: 'z' });
    assert.deepEqual(readdirSync(join(out, 'cells')), [`${cellKey(cellOf(b))}.json`]);
  } finally {
    rmSync(join(out, '..', '..'), { recursive: true, force: true });
  }
});

test('OSM tags become a place: other names only when they differ, trimmed hours, the address, valid Wikidata and Wikipedia tags', () => {
  const p = toPlace({ id: 'n1', lat: 47.5, lon: 19.05, tags: {
    amenity: 'cafe', name: 'Fekete', 'name:en': 'Fekete', 'name:hu': ' Fekete Kávézó ', opening_hours: ' Mo-Fr 08:00-18:00 ',
    'addr:street': 'Király utca', 'addr:housenumber': '12', wikidata: 'Q42', wikipedia: 'hu:Fekete_(kávézó)',
  } });
  assert.deepEqual(p, {
    id: 'n1', lat: 47.5, lon: 19.05, cat: 'food', kind: 'cafe', name: 'Fekete', nameHu: 'Fekete Kávézó', hours: 'Mo-Fr 08:00-18:00',
    addr: 'Király utca 12', wikidata: 'Q42', wikipediaTag: { lang: 'hu', title: 'Fekete (kávézó)' },
  });
  const q = toPlace({ id: 'n2', lat: 47.5, lon: 19.05, tags: {
    amenity: 'cafe', name: 'Fekete', 'name:en': 'Black', 'addr:place': 'Margitsziget', wikidata: 'Q42a', wikipedia: 'Fekete',
  } });
  assert.deepEqual(q, { id: 'n2', lat: 47.5, lon: 19.05, cat: 'food', kind: 'cafe', name: 'Fekete', nameEn: 'Black', addr: 'Margitsziget' });
  assert.equal(toPlace({ id: 'n3', lat: 47.5, lon: 19.05, tags: { amenity: 'cafe' } }), null);
  assert.deepEqual(parseWikipediaTag('zh-min-nan:Budapest'), { lang: 'zh-min-nan', title: 'Budapest' });
  assert.equal(parseWikipediaTag('HU:Budapest'), undefined);
});

test('the join: a name joins sights, culture and stay within 200 m and other places within 100 m, an id beats a name, leftover articles become places with stable ids', () => {
  const at = (m: number) => 47.5 + m / 111195.08;
  const sight = (id: string, name: string, lat: number, extra: Partial<OsmPlace> = {}): OsmPlace => ({ id, lat, lon: 19.05, cat: 'sights', kind: 'monument', name, ...extra });
  const ent = (key: string, hu: string | undefined, lat: number, more: Record<string, string> = {}, qid?: string): Entity =>
    ({ key, qid, lat, lon: 19.05, titles: { ...(hu ? { hu } : {}), ...more }, used: false });
  const places: OsmPlace[] = [
    sight('s1', 'Régi szobor', at(0)),
    sight('s2', 'Új szobor', at(0)),
    { id: 'f1', lat: at(0), lon: 19.05, cat: 'food', kind: 'cafe', name: 'Kávé (Budapest)' },
    { id: 'f2', lat: at(0), lon: 19.05, cat: 'shops', kind: 'books', name: 'Könyvesbolt' },
    sight('s0', 'Kilencedik', at(0)), // listed before s7, which names the same article by its id
    sight('s3', 'Távoli kapu', at(0)),
    sight('s4', 'Bridge', at(0), { nameEn: 'Old Bridge' }),
    sight('s5', 'Lookup by id', at(0), { wikidata: 'Q9' }),
    sight('s6', 'Lookup by title', at(0), { wikipediaTag: { lang: 'de', title: 'Tor' } }),
    sight('s7', 'Kilencedik', at(0), { wikidata: 'Q10' }),
  ];
  const entities = [
    ent('Q1', 'Régi szobor (Budapest)', at(150), { de: 'Alte Statue' }, 'Q1'), // the same name 150 m away: joins s1
    ent('Q2', 'Új szobor', at(120), {}, 'Q2'), // same grid square as Q1: joins s2
    ent('Q3', 'Kávé', at(10), {}, 'Q3'), // the café's own article 10 m away: joins f1, so the café does not show twice
    ent('Q7', 'Könyvesbolt', at(120), {}, 'Q7'), // a shop's name 120 m away: past the 100 m for shops, stays its own
    ent('Q10', 'Kilencedik', at(5), {}, 'Q10'), // s7 names it by id, so s0's name match cannot take it
    ent('Q4', 'Távoli kapu', at(201), {}, 'Q4'), // 201 m: too far, stays its own
    ent('Q5', 'Híd', at(50), { en: 'Old Bridge' }, 'Q5'), // joins s4 by its English name
    ent('hu:Régi kút', 'Régi kút', at(400)), // no Wikidata id: its id comes from its key
    ent('Q6', undefined, at(400), { de: 'Nur Deutsch' }, 'Q6'), // no Hungarian or English article: dropped
  ];
  const lookups = { sitelinks: new Map([['Q9', { hu: 'Kilenc', fr: 'Neuf' }]]), titles: new Map([['de:Tor', { de: 'Tor', en: 'Gate' }]]) };
  const { places: out, stats } = merge(places, entities, lookups);
  const byId = new Map(out.map((p) => [p.id, p]));
  assert.deepEqual(byId.get('s1')?.wiki, { hu: 'Régi szobor (Budapest)', other: { de: 'Alte Statue' } });
  assert.deepEqual(byId.get('s2')?.wiki, { hu: 'Új szobor' });
  assert.deepEqual(byId.get('f1')?.wiki, { hu: 'Kávé' });
  assert.equal(byId.get('f2')?.wiki, undefined);
  assert.deepEqual(byId.get('s7')?.wiki, { hu: 'Kilencedik' });
  assert.equal(byId.get('s0')?.wiki, undefined);
  assert.equal(byId.get('s3')?.wiki, undefined);
  assert.deepEqual(byId.get('s4')?.wiki, { hu: 'Híd', en: 'Old Bridge' });
  assert.deepEqual(byId.get('s5')?.wiki, { hu: 'Kilenc', other: { fr: 'Neuf' } });
  assert.deepEqual(byId.get('s6')?.wiki, { en: 'Gate', other: { de: 'Tor' } });
  for (const p of out) assert.ok(!('wikidata' in p) && !('wikipediaTag' in p), `${p.id} keeps no OSM reference`);
  assert.deepEqual(stats, { byQid: 1, byTag: 0, byName: 4, viaLookup: 2, standalone: 3, notPlaces: 0, notSights: 0 });
  assert.equal(byId.has('q3'), false);
  assert.deepEqual(byId.get('q7'), { id: 'q7', lat: at(120), lon: 19.05, cat: 'sights', kind: 'notable', name: 'Könyvesbolt', wiki: { hu: 'Könyvesbolt' } });
  assert.equal(byId.get('q4')?.name, 'Távoli kapu');
  // FNV-1a of "hu:Régi kút" is 1925025382, "vu3z3a" in base 36 (worked out apart from the code).
  assert.equal(byId.get('avu3z3a')?.name, 'Régi kút');
  assert.equal(byId.has('q6'), false);
});

test('a standalone article takes its English name when it differs, without the bracketed part', () => {
  const e: Entity = { key: 'Q7', qid: 'Q7', lat: 47.5, lon: 19.05, titles: { hu: 'Lánchíd (Budapest)', en: 'Széchenyi Chain Bridge (Budapest)' }, used: false };
  const same: Entity = { key: 'Q8', qid: 'Q8', lat: 47.5, lon: 19.05, titles: { hu: 'Gresham-palota', en: 'Gresham-palota' }, used: false };
  const { places } = merge([], [e, same], { sitelinks: new Map(), titles: new Map() });
  assert.deepEqual(places.map((p) => [p.name, p.nameEn]), [['Lánchíd', 'Széchenyi Chain Bridge'], ['Gresham-palota', undefined]]);
});

test('Wikipedia answers: whole-area articles and huge ones are skipped, a full box is split in four', async () => {
  const rows = [
    { pageid: 1, title: 'Szobor', lat: 47.5, lon: 19.05, type: 'landmark' },
    ...['country', 'state', 'adm1st', 'adm2nd', 'adm3rd', 'city', 'river', 'waterbody', 'forest', 'glacier'].map((type, i) => ({ pageid: 10 + i, title: type, lat: 47.5, lon: 19.05, type })),
    { pageid: 2, title: 'Park', lat: 47.5, lon: 19.05, type: 'landmark', dim: 3000 },
    { pageid: 3, title: 'Hegység', lat: 47.5, lon: 19.05, type: 'landmark', dim: 3001 },
  ];
  const f = fakeFetcher(() => ({ query: { geosearch: rows } }));
  const found = await geosearchBox(f, 'hu', { south: 47.45, west: 19.0, north: 47.55, east: 19.15 });
  assert.deepEqual(found.map((a) => a.pageid).sort(), [1, 2]);
  assert.equal(f.asked.length, 1);
  let first = true;
  const full = fakeFetcher(() => {
    if (first) { first = false; return { query: { geosearch: Array.from({ length: 500 }, (_, i) => ({ pageid: 1000 + i, title: `t${i}`, lat: 47.5, lon: 19.05 })) } }; }
    return { query: { geosearch: [] } };
  });
  await geosearchBox(full, 'hu', { south: 47.45, west: 19.0, north: 47.55, east: 19.15 });
  assert.deepEqual(full.asked.map((u) => u.searchParams.get('gsbbox')), [
    '47.55000|19.00000|47.45000|19.15000',
    '47.50000|19.00000|47.45000|19.07500', '47.50000|19.07500|47.45000|19.15000',
    '47.55000|19.00000|47.50000|19.07500', '47.55000|19.07500|47.50000|19.15000',
  ]);
});

test('Wikidata sitelinks: only Wikipedia editions, in batches of 50, with underscores as dashes', async () => {
  const qids = Array.from({ length: 51 }, (_, i) => `Q${i + 1}`);
  const f = fakeFetcher((u) => {
    const ids = u.searchParams.get('ids')!.split('|');
    const site = (s: string, title: string) => ({ site: s, title });
    return { entities: Object.fromEntries(ids.map((id) => [id, { sitelinks: {
      a: site('huwiki', `hu ${id}`), b: site('enwiki', `en ${id}`), c: site('zh_min_nanwiki', `nan ${id}`), d: site('huwikivoyage', 'no'),
      ...Object.fromEntries(['commons', 'species', 'meta', 'sources', 'wikidata', 'mediawiki', 'outreach', 'incubator', 'wikimania', 'test', 'test2'].map((p) => [p, site(`${p}wiki`, 'no')])),
    } }])) };
  });
  const out = await sitelinks(f, qids);
  assert.deepEqual(f.asked.map((u) => u.searchParams.get('ids')!.split('|').length), [50, 1]);
  assert.equal(f.asked[0].searchParams.get('props'), 'sitelinks');
  assert.equal(out.size, 51);
  assert.deepEqual(out.get('Q51'), { hu: 'hu Q51', en: 'en Q51', 'zh-min-nan': 'nan Q51' });
});

test('titles from OSM tags: answers are filed under the title OSM asked for, across redirects and continued answers', async () => {
  const f = fakeFetcher((u) => {
    assert.equal(u.hostname, 'de.wikipedia.org');
    assert.equal(u.searchParams.get('action'), 'query');
    assert.equal(u.searchParams.get('redirects'), '1');
    assert.equal(u.searchParams.get('ppprop'), 'wikibase_item');
    assert.equal(u.searchParams.get('lllimit'), 'max');
    assert.equal(u.searchParams.get('prop'), 'pageprops|langlinks');
    if (!u.searchParams.get('llcontinue')) {
      return {
        query: {
          normalized: [{ from: 'alte brücke', to: 'Alte brücke' }],
          redirects: [{ from: 'Alte brücke', to: 'Alte Brücke (Budapest)' }],
          pages: [
            { title: 'Alte Brücke (Budapest)', pageprops: { wikibase_item: 'Q5' }, langlinks: [{ lang: 'hu', title: 'Régi híd' }] },
            { title: 'Fehlt', missing: true },
          ],
        },
        continue: { llcontinue: 'x', continue: '||' },
      };
    }
    return { query: { pages: [{ title: 'Alte Brücke (Budapest)', langlinks: [{ lang: 'en', title: 'Old Bridge' }] }] } };
  });
  const out = await titleInfo(f, 'de', ['alte brücke', 'Fehlt']);
  assert.deepEqual([...out], [['alte brücke', { title: 'Alte Brücke (Budapest)', qid: 'Q5', links: { hu: 'Régi híd', en: 'Old Bridge' } }]]);
  assert.equal(f.asked.length, 2);
  assert.equal(f.asked[0].searchParams.get('titles'), 'alte brücke|Fehlt');
});

test('the whole Wikipedia step on a hand-made world: an OSM wikipedia tag no geotagged article covers is looked up by title', async () => {
  const f = fakeFetcher((u) => {
    const p = u.searchParams;
    if (p.get('list') === 'geosearch') return { query: { geosearch: [] } };
    if (u.hostname === 'www.wikidata.org') return { entities: {} };
    if (p.get('titles')) return { query: { pages: [{ title: 'Tor', langlinks: [{ lang: 'hu', title: 'Kapu' }] }] } };
    return { query: { pages: [] } };
  });
  const osm: OsmPlace[] = [{ id: 's1', lat: 47.5, lon: 19.05, cat: 'sights', kind: 'monument', name: 'Kapu', wikipediaTag: { lang: 'de', title: 'Tor' } }];
  const { places, stats } = await enrich(f, osm, [[AREA_RING]]);
  assert.deepEqual(places[0].wiki, { hu: 'Kapu', other: { de: 'Tor' } });
  assert.equal(stats.viaLookup, 1);
});

// The live request code, on a stand-in for fetch: the weekly build depends on it to get past Wikipedia's rate limits.
const stubFetch = (answers: (() => Response)[]) => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const real = globalThis.fetch;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
    const next = answers.shift();
    if (!next) throw new Error('the test gave no more answers');
    return next();
  }) as typeof fetch;
  return { calls, restore: () => { globalThis.fetch = real; } };
};
const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) => () => new Response(JSON.stringify(body), { status, headers });
const fails = (name: string) => () => { const e = new Error(name); e.name = name; throw e; };
const QUICK = (n: number) => ({ pause: { search: 0, other: 0 }, backoff: Array(n).fill(1) });
const URL1 = 'https://hu.wikipedia.org/w/api.php?action=query&titles=Budapest';

test('the fetcher: one request per question, then the cache; the builder named in both User-Agent headers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kilato-wiki-'));
  const stub = stubFetch([reply({ ok: 1 })]);
  try {
    const f = cachedFetcher(dir, { waits: QUICK(0) });
    assert.deepEqual(await f(URL1), { ok: 1 });
    assert.deepEqual(await f(URL1), { ok: 1 });
    assert.deepEqual(f.stats, { hits: 1, fetched: 1 });
    assert.equal(stub.calls.length, 1);
    assert.equal(readdirSync(dir).length, 1);
    const h = stub.calls[0].headers;
    assert.equal(typeof h['User-Agent'], 'string');
    assert.equal(h['User-Agent'], h['Api-User-Agent']);
    assert.match(h['User-Agent'], process.env.KILATO_UA ? /./ : /^Kilato-data-builder\//);
  } finally {
    stub.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the fetcher asks again after busy answers, server errors, timeouts and dropped connections, and honours Retry-After', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kilato-wiki-'));
  const stub = stubFetch([
    reply({}, 429, { 'retry-after': '0.06' }), reply({}, 503, { 'retry-after': 'soon' }), reply({ error: { code: 'maxlag' } }),
    reply({ error: { code: 'cirrussearch-too-busy-error' } }), reply({ error: { code: 'ratelimited' } }),
    fails('TimeoutError'), fails('TypeError'), reply({ ok: 2 }),
  ]);
  try {
    const waits: string[] = [];
    const f = cachedFetcher(dir, { waits: QUICK(7), log: (s) => waits.push(s) });
    assert.deepEqual(await f(URL1), { ok: 2 });
    // Retry-After in seconds is honoured when it is longer than the planned wait; one that is not a number is ignored.
    assert.deepEqual(waits, [
      'waiting 0.06 s after HTTP 429', 'waiting 0.001 s after HTTP 503', 'waiting 0.001 s after maxlag',
      'waiting 0.001 s after cirrussearch-too-busy-error', 'waiting 0.001 s after ratelimited', 'waiting 0.001 s after TimeoutError',
      'waiting 0.001 s after TypeError',
    ]);
    assert.equal(stub.calls.length, 8);
    assert.deepEqual(f.stats, { hits: 0, fetched: 1 });
  } finally {
    stub.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the fetcher does not ask again after a plain error, and gives up when its waits run out', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kilato-wiki-'));
  const stub = stubFetch([reply({}, 404), reply({ error: { code: 'badtitle', info: 'Bad title' } }), fails('SyntaxError'), reply({}, 502), reply({}, 502), reply({}, 502)]);
  try {
    const f = cachedFetcher(dir, { waits: QUICK(2) });
    await assert.rejects(f(URL1), /HTTP 404 for https:\/\/hu\.wikipedia\.org/);
    await assert.rejects(f(URL1), /API error badtitle: Bad title/);
    await assert.rejects(f(URL1), /SyntaxError/);
    assert.equal(stub.calls.length, 3, 'one request each');
    await assert.rejects(f(URL1), /HTTP 502/);
    assert.equal(stub.calls.length, 6, 'the first try and two more');
    assert.equal(readdirSync(dir).length, 0, 'nothing failed is cached');
  } finally {
    stub.restore();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('batches: nothing asked for nothing, 50 in one request, 51 in two', async () => {
  const empty = fakeFetcher(() => ({ entities: {}, query: { pages: [] } }));
  await sitelinks(empty, []);
  await titleInfo(empty, 'de', []);
  await pageInfo(empty, 'hu', []);
  assert.equal(empty.asked.length, 0);
  const s = fakeFetcher(() => ({ entities: {} }));
  await sitelinks(s, Array.from({ length: 50 }, (_, i) => `Q${i + 1}`));
  assert.equal(s.asked.length, 1);
  const t = fakeFetcher(() => ({ query: { pages: [] } }));
  await titleInfo(t, 'de', Array.from({ length: 51 }, (_, i) => `T${i}`));
  assert.deepEqual(t.asked.map((u) => u.searchParams.get('titles')!.split('|').length), [50, 1]);
});

test('page info across continued answers keeps the Wikidata id and gathers every language link', async () => {
  let n = 0;
  const f = fakeFetcher(() => (n++ === 0
    ? { query: { pages: [{ pageid: 1, pageprops: { wikibase_item: 'Q5' }, langlinks: [{ lang: 'de', title: 'Brücke' }] }] }, continue: { llcontinue: '1|fr' } }
    : { query: { pages: [{ pageid: 1, langlinks: [{ lang: 'fr', title: 'Pont' }] }] } }));
  const out = await pageInfo(f, 'hu', [1]);
  assert.deepEqual([...out], [[1, { qid: 'Q5', links: { de: 'Brücke', fr: 'Pont' } }]]);
  assert.equal(f.asked[1].searchParams.get('llcontinue'), '1|fr');
});

test('geosearch over a wide area asks in boxes of at most 0.1 by 0.15 degrees that cover it', async () => {
  const f = fakeFetcher(() => ({ query: { geosearch: [] } }));
  await geosearchBox(f, 'hu', { south: 47.35, west: 18.92, north: 47.62, east: 19.34 });
  const boxes = f.asked.map((u) => u.searchParams.get('gsbbox')!.split('|').map(Number)).map(([n, w, s, e]) => ({ n, w, s, e }));
  assert.ok(boxes.length >= 9, `${boxes.length} boxes`);
  for (const b of boxes) assert.ok(b.n - b.s <= 0.1 + 1e-9 && b.e - b.w <= 0.15 + 1e-9, JSON.stringify(b));
  assert.equal(Math.min(...boxes.map((b) => b.s)), 47.35);
  assert.equal(Math.max(...boxes.map((b) => b.n)), 47.62);
});

test('the name join also covers culture and stay', () => {
  const ent = (qid: string, hu: string): Entity => ({ key: qid, qid, lat: 47.5, lon: 19.05, titles: { hu }, used: false });
  const places: OsmPlace[] = [
    { id: 'c1', lat: 47.5, lon: 19.05, cat: 'culture', kind: 'theatre', name: 'Vígszínház' },
    { id: 'h1', lat: 47.5, lon: 19.05, cat: 'stay', kind: 'hotel', name: 'Gellért Szálló' },
  ];
  const { places: out, stats } = merge(places, [ent('Q1', 'Vígszínház'), ent('Q2', 'Gellért Szálló')], { sitelinks: new Map(), titles: new Map() });
  assert.deepEqual(out.map((p) => p.wiki?.hu), ['Vígszínház', 'Gellért Szálló']);
  assert.equal(stats.byName, 2);
});

test('articles with no OSM place: stops, schools, streets, districts, companies and events stay out; buildings and squares stay', () => {
  const hu = (title: string, types: string[] = []) => notAPlace({ titles: { hu: title }, types });
  // Left out in the recorded Deák tér answers, each for its reason.
  for (const [title, type] of [
    ['Erzsébet tér autóbusz-pályaudvar', 'rail'], ['Deák Ferenc tér metróállomás', 'rail'], ['Deák Téri Evangélikus Gimnázium', 'edu'],
  ]) assert.equal(hu(title, [type]), `type ${type}`, title);
  for (const title of [
    'Anker köz', 'Harmincad utca', 'Bécsi utca', 'Deák Ferenc utca (Budapest)', 'Andrássy út', 'Nagykörút', 'Belgrád rakpart', 'Városligeti fasor',
    'Rózsavölgyi és Társa Kiadó', 'Grill Károly Könyvkiadóvállalata', 'Budapest villamosvonal-hálózata', 'Aranykéz utcai robbantás',
    'Budapesti 1. sz. országgyűlési egyéni választókerület (2014–2026)', 'Budapest XII. kerülete', 'Háttér Társaság', 'Magyar Természetjáró Szövetség',
    'Ganz és Társa Rt.', 'Timót utca megállóhely', 'Csepel HÉV-állomás', 'Budai Vár ostroma',
  ]) assert.equal(hu(title), `title ${title}`, title);
  // Kept: buildings, squares, monuments, bridges, hills, hotels, a courtyard.
  for (const title of [
    'Szent István-bazilika (Budapest)', 'Deák Ferenc tér (Budapest)', 'Anker-palota', 'Vörösmarty tér (Budapest)', 'Hősök tere', 'József nádor emlékmű',
    'Gozsdu-udvar', 'Lánchíd', 'Gellért-hegy', 'Hét választófejedelem szálloda', 'Az Adriai Biztosító Társulat székháza', 'Vigadó tér',
  ]) assert.equal(hu(title), null, title);
  // Landmarks and untyped articles are judged by title; a mountain or a hotel type stays.
  assert.equal(hu('Várhegy (Buda)', ['mountain']), null);
  assert.equal(hu('Szent István-bazilika (Budapest)', ['landmark']), null);
  // English titles, also through the bracket.
  for (const title of ['Váci Street', 'Andrássy Avenue', 'Keleti railway station', 'Deák Ferenc tér (Budapest Metro)', 'Budapest Metro Line 1', 'District V', 'Budapest Transport Company']) {
    assert.equal(notAPlace({ titles: { en: title } }), `title ${title}`, title);
  }
  assert.equal(notAPlace({ titles: { en: "St. Stephen's Basilica" } }), null);
  // Events, crimes and lists that Wikidata gives no class (the third judge's examples), in any language.
  for (const title of ['2013-as soroksári gyilkosság', 'Fenyő-gyilkosság', 'Hungária körúti bankrablás', 'Sápi Attila eltűnése', 'Tüntetések a Broadway jegyirodánál',
    "Expo '96", 'Műegyetemi lőtértűz', 'Sziget Fesztivál 2025', '2019-es budapesti hajókatasztrófa']) assert.equal(hu(title), `title ${title}`, title);
  for (const title of ['2016 Red Bull Air Race of Budapest', 'List of ambassadors of China to Hungary']) assert.equal(notAPlace({ titles: { en: title } }), `title ${title}`, title);
  // A year inside a name, a tower or a fire station are not events.
  for (const title of ['Tűztorony', 'Millenniumi emlékmű', '1956-os emlékmű (Budapest)'.replace('1956-os ', 'Az 1956-os ')]) assert.equal(hu(title), null, title);
  // Only Hungarian rules for Hungarian titles: a German "Straße" title is not judged, the Hungarian one is.
  assert.equal(notAPlace({ titles: { de: 'Váci utca' } }), null);
  // The other language marked the subject as a whole area: the article that came in without a type stays out too.
  const skipped = new Set(['hu:Pestszentimre']);
  assert.equal(notAPlace({ titles: { en: 'Pestszentimre', hu: 'Pestszentimre' } }, skipped), 'an area in hu');
  assert.equal(notAPlace({ titles: { en: 'Pestszentimre' } }, skipped), null);
});

test('geosearch remembers the titles it leaves out as areas, and the join leaves the same subject out in the other language', async () => {
  const f = fakeFetcher(() => ({ query: { geosearch: [
    { pageid: 1, title: 'Pestszentimre', lat: 47.5, lon: 19.05, type: 'city' },
    { pageid: 2, title: 'Duna', lat: 47.5, lon: 19.05, type: 'landmark', dim: 9000 },
    { pageid: 3, title: 'Szobor', lat: 47.5, lon: 19.05, type: 'landmark' },
  ] } }));
  const skipped = new Set<string>();
  const found = await geosearchBox(f, 'hu', { south: 47.45, west: 19.0, north: 47.55, east: 19.15 }, () => {}, skipped);
  assert.deepEqual(found.map((a) => a.title), ['Szobor']);
  assert.deepEqual([...skipped].sort(), ['hu:Duna', 'hu:Pestszentimre']);
  const area: Entity = { key: 'Q1', qid: 'Q1', lat: 47.5, lon: 19.05, titles: { en: 'Pestszentimre', hu: 'Pestszentimre' }, used: false, types: [] };
  const statue: Entity = { key: 'Q2', qid: 'Q2', lat: 47.5, lon: 19.05, titles: { en: 'Statue', hu: 'Szobor' }, used: false, types: ['landmark'] };
  const { places, stats } = merge([], [area, statue], { sitelinks: new Map(), titles: new Map() }, skipped);
  assert.deepEqual(places.map((p) => p.name), ['Szobor']);
  assert.equal(stats.notPlaces, 1);
});

test('what an article is: the nearest class decides between "not a sight" and "a sight", and a sight beats an organisation', () => {
  // A small made-up class tree with the real ids of the roots (comments name them).
  const parents = new Map<string, string[]>([
    ['Qcave', ['Qnatcav']], ['Qnatcav', ['Q618123']], ['Q618123', ['Qx1']], ['Qx1', ['Qx2']], ['Qx2', ['Q1190554']], // a cave kind -> ... feature, and far up "occurrence"
    ['Qmurder', ['Q83267']], // murder -> crime
    ['Qsteammill', ['Qmill']], ['Qmill', ['Q41176', 'Q83405']], // steam mill -> mill -> building and factory, the same distance
    ['Qhotel', ['Q4830453', 'Qlodging']], ['Qlodging', ['Qbuildingtype']], ['Qbuildingtype', ['Q41176']], // hotel -> business (1 step) and building (3 steps)
    ['Qngo', ['Q43229']], // NGO -> organisation
    ['Qartmuseum', ['Q33506']], // art museum -> museum
  ]);
  assert.deepEqual(whatItIs(['Qcave'], parents), { is: 'sight', via: 'Q618123' }); // occurrence is 5 steps up, the feature 2
  assert.deepEqual(whatItIs(['Qmurder'], parents), { is: 'not', via: 'Q83267' });
  assert.deepEqual(whatItIs(['Qsteammill'], parents), { is: 'not', via: 'Q83405' }); // a tie goes to "not a sight"
  assert.deepEqual(whatItIs(['Qhotel'], parents), { is: 'sight', via: 'Q41176' }); // a building beats a business at any distance
  assert.deepEqual(whatItIs(['Qngo'], parents), { is: 'not', via: 'Q43229' });
  assert.deepEqual(whatItIs(['Q1497364', 'Q83620'], new Map([['Q1497364', ['Q811979']]])), { is: 'sight', via: 'Q811979' }); // Gozsdu-udvar: building complex and passage
  // A factory that is itself a museum or a listed monument stays.
  assert.deepEqual(whatItIs(['Q83405', 'Q33506'], parents), { is: 'sight', via: 'Q33506' });
  assert.deepEqual(whatItIs(['Q83405', 'Q811165'], parents), { is: 'sight', via: 'Q811165' });
  assert.deepEqual(whatItIs(['Qartmuseum'], parents), { is: 'sight', via: 'Q33506' });
  // Nothing known: unknown, and the title rules decide.
  assert.deepEqual(whatItIs([], parents), { is: 'unknown' });
  assert.deepEqual(whatItIs(['Qnothing'], parents), { is: 'unknown' });
  // Only `depth` steps up are looked at: four by default, so a building four steps up counts and five steps up does not.
  assert.deepEqual(whatItIs(['Qcave'], parents, 1), { is: 'unknown' });
  const chain = new Map([['Qa', ['Qb']], ['Qb', ['Qc']], ['Qc', ['Qd']], ['Qd', ['Q41176']], ['Q0', ['Qa']]]);
  assert.deepEqual(whatItIs(['Qa'], chain), { is: 'sight', via: 'Q41176' });
  assert.deepEqual(whatItIs(['Q0'], chain), { is: 'unknown' });
  // The nearest sight class counts, not the farthest: a building one step up beats a factory two steps up, though a
  // structure three steps up would not.
  const mixed = new Map([['Qx', ['Q41176', 'Qy']], ['Qy', ['Q83405']], ['Q41176', ['Qz']], ['Qz', ['Q811979']]]);
  assert.deepEqual(whatItIs(['Qx'], mixed), { is: 'sight', via: 'Q41176' });
});

test('the join leaves out an article Wikidata calls a crime, a ministry or a company, and keeps the square', () => {
  const ent = (qid: string, hu: string): Entity => ({ key: qid, qid, lat: 47.5, lon: 19.05, titles: { hu }, used: false });
  const entities = [ent('Q1', 'Egy tér'), ent('Q2', 'Egy eset'), ent('Q3', 'Egy minisztérium'), ent('Q4', 'Egy cég'), ent('Q5', 'Valami')];
  const cls = {
    instanceOf: new Map([['Q1', ['Q174782']], ['Q2', ['Q83267']], ['Q3', ['Q192350']], ['Q4', ['Q783794']], ['Q5', []]]),
    parents: new Map<string, string[]>(),
  };
  const empty = { sitelinks: new Map(), titles: new Map() };
  const without = merge([], entities, empty);
  assert.deepEqual(without.standalone.map((e) => e.qid), ['Q1', 'Q2', 'Q3', 'Q4', 'Q5']);
  const { places, stats } = merge([], entities, empty, new Set(), cls);
  assert.deepEqual(places.map((p) => p.name), ['Egy tér', 'Valami']);
  assert.equal(stats.notSights, 3);
  assert.equal(stats.standalone, 2);
});

test('Wikidata classes: P31 for the items in batches of 50, then P279 parents level by level, never asking twice', async () => {
  const tree: Record<string, { P31?: string[]; P279?: string[] }> = { C1: { P279: ['C2'] }, C2: { P279: ['C3'] }, C3: { P279: ['C1'] } }; // a loop
  const items = Array.from({ length: 51 }, (_, i) => `Q${i + 1}`);
  for (const q of items) tree[q] = { P31: [q === 'Q51' ? 'C2' : 'C1'] };
  const claim = (id: string) => ({ mainsnak: { datavalue: { value: { id } } } });
  const f = fakeFetcher((u) => ({
    entities: Object.fromEntries(u.searchParams.get('ids')!.split('|').map((id) => [id, { claims: Object.fromEntries(Object.entries(tree[id] ?? {}).map(([p, v]) => [p, (v as string[]).map(claim)])) }])),
  }));
  const c = await classes(f, items);
  assert.equal(c.instanceOf.get('Q1')![0], 'C1');
  assert.deepEqual(c.instanceOf.get('Q51'), ['C2']);
  assert.deepEqual([...c.parents].sort(), [['C1', ['C2']], ['C2', ['C3']], ['C3', ['C1']]]);
  // 51 items in two requests, then C1 and C2 in one, then C3 in one; the loop back to C1 asks nothing.
  assert.deepEqual(f.asked.map((u) => u.searchParams.get('ids')!.split('|').length), [50, 1, 2, 1]);
  assert.ok(f.asked.every((u) => u.hostname === 'www.wikidata.org' && u.searchParams.get('props') === 'claims'));
  // A depth of 0 asks for the items' P31 only.
  const g = fakeFetcher(() => ({ entities: {} }));
  const d0 = await classes(g, ['Q1'], 0);
  assert.equal(g.asked.length, 1);
  assert.deepEqual(d0.instanceOf.get('Q1'), []);
});
