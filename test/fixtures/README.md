# Test fixtures

Recorded data for the tests, so that no test calls OpenStreetMap, Wikipedia or the tile server.

| Path | What | Made by |
|---|---|---|
| `data/` | A slice of a real build: the data cells within 1 km of Deák tér (and 600 m south of it, for the walk test), Újpest centre and Csepel centre, a `meta.json` listing only those cells, and the search rows within 1 km of those points | `node test/fixtures/make-fixtures.ts`, after `npm run data` |
| `osm-deak.ndjson` | The OSM places of a small area around Deák tér, as the extractor writes them | `node test/fixtures/record-wiki.ts` |
| `wiki/` | The Wikipedia and Wikidata API answers for the same area (six requests), stored by the SHA-1 of the URL | `node test/fixtures/record-wiki.ts` |
| `area.ts` | The bounds of that area | by hand |
| `tile.png` | A plain map tile drawn for the tests, used in place of every OpenStreetMap tile | by hand |

The end-to-end tests change the dates in `meta.json` as they load it, so that the data looks one day old (or 12 days,
in the stale-data test) whenever the tests run.

## Licences

The places come from OpenStreetMap: © OpenStreetMap contributors, available under the Open Database Licence (ODbL),
https://www.openstreetmap.org/copyright.

The article titles and language links come from Wikipedia and Wikidata. Wikipedia text is available under CC BY-SA 4.0,
https://creativecommons.org/licenses/by-sa/4.0/. Wikidata is available under CC0.
