# Real data check

Measured on 2026-12-08 on a Raspberry Pi. The data was built from the Geofabrik Hungary extract of that day and from the
Hungarian and English Wikipedia. The comparison is against the planning answers in `intent/2026-12-08-kilato-mvp.md`.
Distances are haversine, within 1,000 m of the point.

| Point | Measure | Intent | Measured | Difference |
|---|---|---|---|---|
| Újpest centre (47.5600, 19.0890) | OSM features with `shop=*` | 331 | 341 | +3% |
| Újpest centre | in the page's Shops filter | (331) | 204 | −38%, see 1 |
| Újpest centre | cafés and restaurants | 70 | 71 food and drink amenities, 29 `cafe` or `restaurant` | +1%, see 2 |
| Újpest centre | shops with opening hours | about two thirds | 219 of 341 (64%) | in line |
| Újpest centre | Hungarian / English articles | 29 / 5 | 27 / 6 | −7% / +20%, see 3 |
| Deák tér (47.4979, 19.0540) | Hungarian / English articles | 252 / 75 | 268 / 93 | +6% / +24%, see 3 |
| Csepel centre (47.4300, 19.0700) | Hungarian / English articles | 15 / 2 | 13 / 2 | −13% / 0% |

All places the page shows within 1 km:

| Point | Total | Sights | Food & drink | Shops | Services | Other |
|---|---|---|---|---|---|---|
| Deák tér | 3,213 | 475 | 1,144 | 736 | 474 | 384 |
| Újpest centre | 581 | | 86 | 204 | 131 | |
| Csepel centre | 264 | | 53 | 101 | 39 | |

## Reasons for the differences over 20%

1. **Shops in the filter.** OSM tags hairdressers, bakeries and pharmacies as `shop=*`. The page puts them where a walker
   looks for them: of the 341, 202 are Shops, 75 Services, 18 Food & drink and 9 Health. It also hides 34 unnamed ones
   (18 of them are `shop=vacant`), and 3 are kinds it does not list.
2. **Cafés and restaurants.** The intent's 70 matches every food and drink amenity (café, restaurant, fast food, bar, pub,
   ice cream): 71. Only 29 are tagged `cafe` or `restaurant`.
3. **English articles.** The page counts a place as having an English article when its Wikidata item links to one. That
   includes articles whose own coordinates are elsewhere or missing, which a plain coordinate search finds only in
   Hungarian. At Újpest the +20% is 6 against 5.

Offices are not in the page, so the intent's 36 offices are not compared.

## Size on a phone

The 9 data cells a phone loads at Deák tér, the densest point: 1,061 KB raw, 285 KB gzipped. Újpest: 6 cells, 30 KB
gzipped. Csepel: 6 cells, 15 KB gzipped. The whole city is 412 cells, 1.3 MB gzipped. The search index, loaded only when
the user opens search, is 602 KB gzipped.

## Build time on the Pi

About 15 minutes in all, measured in two runs: extracting Budapest from the Hungary file took 134 s, and the rest took
787 s, of which Wikipedia took 784 s at a polite pace of one search request every 4 s.
