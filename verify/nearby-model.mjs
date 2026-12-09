// The model of the nearby list for verify/nearby-check.mjs. The steps are the page's own functions in src/core/listing.ts,
// and the list is the page's own listOf. Everything the properties compare against is worked out here independently:
// distances with a separate haversine, the data cells from the grid docs/spec.md gives, which places count, the expected
// order, and whether a place is open, from a table worked out by hand.
import { initialList, listOf, loadCell, moveTo, setNow, setOrder, toggleCategory } from '../src/core/listing.ts';

// docs/spec.md, "The 1 km circle": a location fix moves the center only when it is 15 m or more from it.
const MIN_MOVE_M = 15;
import { parseHours } from '../src/core/hours.ts';

// ---------- the world: a square "city", four positions and ten places ----------

const M_LAT = 1 / 111195.08; // degrees of latitude per metre on the page's sphere
const cosA = Math.cos((47.4979 * Math.PI) / 180);
const at = (north, east) => ({ lat: 47.4979 + north * M_LAT, lon: 19.054 + (east * M_LAT) / cosA });

export const A = at(0, 0); // Deák tér
export const B = at(10, 0); // 10 m from A: jitter, ignored while A is the center
export const C = at(-600, 0); // 600 m south of A
export const D = at(1290, 0); // just past the city's north edge, 291 m from the edge café: outside the city, near loaded places

const BOX = { south: 47.45, north: 47.508, west: 19.0, east: 19.1 };
const boundary = [[[[BOX.west, BOX.south], [BOX.east, BOX.south], [BOX.east, BOX.north], [BOX.west, BOX.north], [BOX.west, BOX.south]]]];
const insideCity = (p) => p.lat > BOX.south && p.lat < BOX.north && p.lon > BOX.west && p.lon < BOX.east;

const H = {
  daily8to18: 'Mo-Su 08:00-18:00',
  weekdays9to17: 'Mo-Fr 09:00-17:00',
  early: 'Mo-Su 07:30-08:30',
  comment: 'Mo-Fr 09:00-17:00 "by appointment"',
};
const raw = [
  { id: 'p1', ...at(0, 0), cat: 'sights', kind: 'museum', name: 'Museum', hours: H.daily8to18, wiki: { hu: 'Múzeum' } },
  { id: 'p2', ...at(999, 0), cat: 'food', kind: 'cafe', name: 'Edge café' },
  { id: 'p3', ...at(1001, 0), cat: 'food', kind: 'cafe', name: 'Past the edge' },
  { id: 'p4', ...at(0, 500), cat: 'shops', kind: 'books', name: 'Books east', hours: H.weekdays9to17 },
  { id: 'p5', ...at(-300, 0), cat: 'food', kind: 'bakery', name: 'Early bakery', hours: H.early },
  { id: 'p6', ...at(0, -800), cat: 'sights', kind: 'notable', name: 'Notable article', wiki: { en: 'Monument' } }, // an article with no OSM place
  { id: 'p7', ...at(0, -500), cat: 'shops', kind: 'books', name: 'Books west', hours: H.weekdays9to17 },
  { id: 'p8', ...at(-1300, 0), cat: 'food', kind: 'cafe', name: 'South café', hours: H.comment },
  { id: 'p9', ...at(-600, 20), cat: 'shops', kind: 'gift', name: 'Corner shop', hours: H.daily8to18 },
  // p9's twin in the same spot: same distance and score, so only the id puts it first; it comes after p9 in its cell
  { id: 'p0', ...at(-600, 20), cat: 'shops', kind: 'gift', name: 'Twin shop', hours: H.daily8to18 },
];
export const PLACES = raw.map((p) => ({ ...p, parsed: p.hours ? parseHours(p.hours) : undefined }));
// The data grid as docs/spec.md gives it: cells of 0.01 degrees of latitude by 0.015 of longitude, named "<row>_<column>".
const cellOfSpec = (p) => `${Math.floor(p.lat / 0.01)}_${Math.floor(p.lon / 0.015)}`;
const byCell = new Map();
for (const p of PLACES) {
  const k = cellOfSpec(p);
  if (!byCell.has(k)) byCell.set(k, []);
  byCell.get(k).push(p);
}
export const PLACE_CELLS = [...byCell.keys()].sort();
export const WORLD = { boundary, cell: (k) => byCell.get(k) ?? [] };

// ---------- clock values, and the open-now table worked out by hand ----------

const t = (y, m, d, wd, h, mm) => ({ y, m, d, wd, min: h * 60 + mm });
export const TIMES = {
  wed0000: t(2026, 12, 9, 2, 0, 0), // midnight: the first minute of a day is a time like any other
  tue2359: t(2026, 12, 8, 1, 23, 59), // the last minute of a day, after every closing time
  tue0800: t(2026, 12, 8, 1, 8, 0),
  tue0830: t(2026, 12, 8, 1, 8, 30),
  xmas1000: t(2026, 12, 25, 4, 10, 0), // a Friday and a public holiday; none of these hours say PH, so the page cannot tell
};
const nameOf = (time) => Object.keys(TIMES).find((k) => JSON.stringify(TIMES[k]) === JSON.stringify(time));
// Closing times are exclusive: 08:30 is closed for 07:30-08:30. The full hours table is test/unit/hours.test.ts.
const OPEN = {
  [H.daily8to18]: { wed0000: 'closed', tue2359: 'closed', tue0800: 'open', tue0830: 'open', xmas1000: 'unclear' },
  [H.weekdays9to17]: { wed0000: 'closed', tue2359: 'closed', tue0800: 'closed', tue0830: 'closed', xmas1000: 'unclear' },
  [H.early]: { wed0000: 'closed', tue2359: 'closed', tue0800: 'open', tue0830: 'closed', xmas1000: 'unclear' },
  [H.comment]: { wed0000: 'unclear', tue2359: 'unclear', tue0800: 'unclear', tue0830: 'unclear', xmas1000: 'unclear' },
};
const expectedHours = (p, time) => (p.hours ? OPEN[p.hours][nameOf(time)] : null);

// ---------- the independent oracle ----------

function haversine(a, b) {
  const R = 6371008.8, r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const CAT_W = { sights: 1, culture: 0.8, food: 0.7, shops: 0.5, health: 0.4, services: 0.35, stay: 0.3, basics: 0.25 };
const NOTABLE_W = 0.5; // a notable place weighs as much as a shop
const OPEN_W = { open: 1, unclear: 0.5, closed: 0 };
/** The score as docs/spec.md writes it, worked out here and not by the page's function. */
function specScore(p, distance, hours) {
  const closeness = Math.max(0, 1 - distance / 1000);
  const wiki = p.wiki && (p.wiki.hu || p.wiki.en) ? 1 : 0;
  return 0.4 * closeness + 0.25 * wiki + 0.2 * (p.kind === 'notable' ? NOTABLE_W : CAT_W[p.cat]) + 0.15 * (hours ? OPEN_W[hours] : 0.5);
}
/** The places the list must hold, by the spec. */
export function expectedIds(s) {
  if (!s.center || !insideCity(s.center)) return [];
  const loaded = new Set(s.loaded);
  return PLACES.filter((p) => loaded.has(cellOfSpec(p)) && haversine(s.center, p) <= 1000 && (s.active.length === 0 || s.active.includes(p.cat)))
    .map((p) => p.id).sort();
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const rest = (s, ...fields) => JSON.stringify(Object.fromEntries(Object.entries(s).filter(([k]) => !fields.includes(k))));
// The invariants all read the list; work it out once per state (states are plain data, so their text is a key).
const lists = new Map();
const list = (s) => {
  const key = JSON.stringify(s);
  let rows = lists.get(key);
  if (!rows) { rows = listOf(s, WORLD); lists.set(key, rows); }
  return rows;
};
const placeOf = (id) => PLACES.find((p) => p.id === id);

export const model = {
  name: 'nearby list: 4 positions, 10 places in a square city, 3 categories, 2 orders, 5 clock times',
  assumptions: [
    'the places, cells and positions are the ten and four written above; the real city has more of each, and the rules do not depend on how many',
    'only three categories (sights, food, shops) are switched; the others take the same code path',
    'cells that hold no place are not loaded in the model; an empty cell adds nothing to the list',
    'the clock is set to five chosen times: midnight, the last minute of a day, the opening minute, the closing minute of a short span, and a public holiday on a Friday; the full hours table is the hours-table row',
    'one page, one state, no concurrent steps; loading is modelled as a step that eventually happens',
    'every step that stays possible is eventually taken (strong fairness)',
  ],
  init: () => {
    // The page starts with no center, nothing outside, every category, nearest first and nothing loaded.
    const s = initialList(TIMES.wed0000);
    const want = { center: null, outside: false, active: [], order: 'nearest', now: TIMES.wed0000, loaded: [] };
    for (const k of Object.keys(want)) if (!same(s[k], want[k])) throw new Error(`the first state has ${k} ${JSON.stringify(s[k])}, the spec says ${JSON.stringify(want[k])}`);
    if (Object.keys(s).length !== Object.keys(want).length) throw new Error(`the first state has other fields: ${Object.keys(s)}`);
    return s;
  },
  terminal: () => false,
  actions: [
    {
      name: 'fix', // a location fix from the phone: ignored when it is less than 15 m from the current center
      params: () => [A, B, C, D],
      pre: (s, p) => !s.center || haversine(s.center, p) >= MIN_MOVE_M,
      refuses: 'unchanged',
      apply: (s, p) => moveTo(s, p, WORLD),
      post: [
        (b, a, p) => same(a.center, p) || 'the center must be the fix',
        (b, a, p) => a.outside === !insideCity(p) || 'outside must say whether the fix is outside the city',
        (b, a) => rest(a, 'center', 'outside') === rest(b, 'center', 'outside') || 'a fix changes only the center',
      ],
    },
    {
      name: 'jump', // a tap on the map, a search hit or "back to me": always moves, but only to a real position
      params: () => [A, C, D, { lat: Number.NaN, lon: 19 }, { lat: 47.5, lon: Number.NaN }, { lat: 91, lon: 19 }, { lat: 47.5, lon: -181 }],
      pre: (s, p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180,
      refuses: 'throw',
      apply: (s, p) => moveTo(s, p, WORLD, true),
      post: [
        (b, a, p) => same(a.center, p) || 'the center must be where the user jumped',
        (b, a, p) => a.outside === !insideCity(p) || 'outside must say whether the point is outside the city',
        (b, a) => rest(a, 'center', 'outside') === rest(b, 'center', 'outside') || 'a jump changes only the center',
      ],
    },
    {
      name: 'category',
      params: () => [null, 'sights', 'food', 'shops', 'museums'],
      pre: (s, c) => c === null || ['sights', 'food', 'shops'].includes(c),
      refuses: 'throw',
      apply: toggleCategory,
      post: [
        (b, a, c) => {
          const want = c === null ? [] : b.active.includes(c) ? b.active.filter((x) => x !== c) : [...b.active, c];
          const order = ['sights', 'food', 'shops'];
          return same(a.active, order.filter((x) => want.includes(x))) || 'the chip must switch exactly that category, and All switches them all off';
        },
        (b, a) => rest(a, 'active') === rest(b, 'active') || 'a chip changes only the categories',
      ],
    },
    {
      name: 'order',
      params: () => ['nearest', 'relevant', 'random'],
      pre: (s, o) => o === 'nearest' || o === 'relevant',
      refuses: 'throw',
      apply: setOrder,
      post: [
        (b, a, o) => a.order === o || 'the order must be the one chosen',
        (b, a) => rest(a, 'order') === rest(b, 'order') || 'the order switch changes only the order',
      ],
    },
    {
      name: 'clock',
      params: () => [...Object.values(TIMES), { ...TIMES.tue2359, min: 1440 }, { ...TIMES.wed0000, min: -1 }, { ...TIMES.tue2359, min: 420.5 }, { ...TIMES.tue2359, wd: 3 }, { ...TIMES.tue2359, m: 2, d: 30, wd: 0 }],
      pre: (s, time) => nameOf(time) !== undefined,
      refuses: 'throw',
      apply: setNow,
      post: [
        (b, a, time) => same(a.now, time) || 'the clock must read the time it was set to',
        (b, a) => rest(a, 'now') === rest(b, 'now') || 'setting the clock changes only the clock',
      ],
    },
    {
      name: 'load',
      params: () => [...PLACE_CELLS, 'not-a-cell'],
      pre: (s, k) => /^\d+_\d+$/.test(k),
      refuses: 'throw',
      apply: loadCell,
      post: [
        (b, a, k) => same(a.loaded, [...new Set([...b.loaded, k])].sort()) || 'the loaded cells must gain exactly this cell, sorted, once',
        (b, a) => rest(a, 'loaded') === rest(b, 'loaded') || 'loading changes only the loaded cells',
      ],
    },
  ],
  invariants: [
    {
      name: 'state-shape',
      holds: (s) => {
        const cats = ['sights', 'food', 'shops'];
        if (s.center !== null && !(Number.isFinite(s.center.lat) && Number.isFinite(s.center.lon))) return 'the center is neither none nor a position';
        if (typeof s.outside !== 'boolean' || (s.center === null && s.outside)) return 'outside must be a yes or no, and no while there is no center';
        if (!same(s.active, cats.filter((c) => s.active.includes(c)))) return 'the categories must be known, once each, in the chip order';
        if (s.order !== 'nearest' && s.order !== 'relevant') return 'the order must be nearest or relevant';
        if (nameOf(s.now) === undefined) return 'the clock must read one of the times it was set to';
        if (!same(s.loaded, [...new Set(s.loaded)].sort())) return 'the loaded cells must be sorted, once each';
        return true;
      },
    },
    { name: 'exactly-the-right-places', holds: (s) => same(list(s).map((r) => r.place.id).sort(), expectedIds(s)) || `listed ${list(s).map((r) => r.place.id)} but the spec says ${expectedIds(s)}` },
    { name: 'none-past-1000-m', holds: (s) => list(s).every((r) => r.distance <= 1000) || 'a listed place is farther than 1000 m' },
    { name: 'distance-is-right', holds: (s) => list(s).every((r) => Math.abs(r.distance - haversine(s.center, r.place)) < 0.01) || 'a distance differs from the haversine distance' },
    {
      name: 'nearest-order',
      holds: (s) => {
        if (s.order !== 'nearest') return true;
        const rows = list(s);
        for (let i = 1; i < rows.length; i++) {
          const p = rows[i - 1], q = rows[i];
          if (q.distance < p.distance || (q.distance === p.distance && q.place.id < p.place.id)) return `${q.place.id} comes after ${p.place.id} but is nearer`;
        }
        return true;
      },
    },
    {
      name: 'relevant-order',
      holds: (s) => {
        if (s.order !== 'relevant') return true;
        const rows = list(s).map((r) => ({ id: r.place.id, d: r.distance, sc: Math.round(specScore(r.place, r.distance, expectedHours(r.place, s.now)) * 1e9) / 1e9 }));
        for (let i = 1; i < rows.length; i++) {
          const p = rows[i - 1], q = rows[i];
          if (q.sc > p.sc || (q.sc === p.sc && (q.d < p.d || (q.d === p.d && q.id < p.id)))) return `${q.id} (score ${q.sc}) comes after ${p.id} (score ${p.sc})`;
        }
        return true;
      },
    },
    { name: 'score-matches-the-spec', holds: (s) => list(s).every((r) => Math.abs(r.score - specScore(r.place, r.distance, expectedHours(r.place, s.now))) < 1e-6) || 'a score differs from the weights in docs/spec.md' },
    { name: 'score-between-0-and-1', holds: (s) => list(s).every((r) => r.score >= 0 && r.score <= 1) || 'a score is outside 0 to 1' },
    { name: 'open-only-when-the-hours-say-so', holds: (s) => list(s).every((r) => (r.hours?.state ?? null) === expectedHours(r.place, s.now)) || 'a place shows an open-now state its hours do not give at that minute' },
    { name: 'outside-lists-nothing', holds: (s) => !(s.outside || !s.center) || list(s).length === 0 || 'a list was shown with no center or outside the city' },
  ],
  liveness: [
    {
      name: 'the-list-catches-up-with-a-move',
      from: (s) => s.center !== null && !s.outside && PLACE_CELLS.some((k) => !s.loaded.includes(k)),
      to: (s) => s.center !== null && PLACE_CELLS.every((k) => s.loaded.includes(k)),
    },
    {
      name: 'the-early-bakery-shows-open-once-the-clock-reaches-07-30',
      from: (s) => s.now.min < 450,
      to: (s) => list(s).some((r) => r.place.id === 'p5' && r.hours?.state === 'open'),
    },
  ],
};
