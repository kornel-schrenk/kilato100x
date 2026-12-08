import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearby, score, WEIGHTS, type Place } from '../../src/core/nearby.ts';
import { parseHours, type Local } from '../../src/core/hours.ts';
import { classify, isShown } from '../../src/core/categories.ts';

const C = { lat: 47.5, lon: 19.05 };
const north = (m: number) => C.lat + m / 111195.08;
const TUE_NOON: Local = { y: 2026, m: 12, d: 8, wd: 1, min: 12 * 60 };

const mk = (id: string, m: number, extra: Partial<Place> = {}): Place => {
  const p: Place = { id, lat: north(m), lon: C.lon, cat: 'food', kind: 'cafe', name: id, ...extra };
  if (p.hours) p.parsed = parseHours(p.hours);
  return p;
};

test('the list holds exactly the places within 1 km, nearest first, ties by id', () => {
  const places = [mk('far', 1001), mk('b', 300), mk('a', 300), mk('edge', 999), mk('near', 10)];
  const rows = nearby(places, C, new Set(), 'nearest', TUE_NOON);
  assert.deepEqual(rows.map((r) => r.place.id), ['near', 'a', 'b', 'edge']);
});

test('category filters work with both orders', () => {
  const places = [mk('cafe', 100), mk('museum', 200, { cat: 'sights', kind: 'museum' }), mk('shop', 50, { cat: 'shops', kind: 'books' })];
  for (const order of ['nearest', 'relevant'] as const) {
    assert.deepEqual(nearby(places, C, new Set(['sights', 'shops']), order, TUE_NOON).map((r) => r.place.id).sort(), ['museum', 'shop']);
  }
});

test('most relevant: a sight with an article beats a closer café; open beats closed', () => {
  const places = [
    mk('cafe-near', 50),
    mk('basilica', 600, { cat: 'sights', kind: 'place_of_worship', wiki: { hu: 'Szent István-bazilika' } }),
    mk('cafe-open', 400, { hours: 'Mo-Su 08:00-20:00' }),
    mk('cafe-closed', 400, { hours: 'Mo-Su 18:00-20:00' }),
  ];
  const ids = nearby(places, C, new Set(), 'relevant', TUE_NOON).map((r) => r.place.id);
  assert.equal(ids[0], 'basilica');
  assert.ok(ids.indexOf('cafe-open') < ids.indexOf('cafe-closed'));
});

test('score: hand-worked values from the weights in docs/spec.md', () => {
  assert.equal(WEIGHTS.distance + WEIGHTS.wiki + WEIGHTS.category + WEIGHTS.open, 1);
  // A sight at 0 m with an article, open: 0.40 + 0.25 + 0.20 · 1 + 0.15 · 1 = 1
  assert.equal(score(0, 'sights', true, 'open'), 1);
  // A shop at 500 m, no article, closed: 0.40 · 0.5 + 0 + 0.20 · 0.5 + 0 = 0.3
  assert.equal(score(500, 'shops', false, 'closed'), 0.3);
  // A café at 250 m, no article, no hours: 0.40 · 0.75 + 0 + 0.20 · 0.7 + 0.15 · 0.5 = 0.515
  assert.equal(score(250, 'food', false, null), 0.515);
  // At the edge of the circle distance counts nothing: a toilet at 1000 m with unclear hours: 0 + 0 + 0.05 + 0.075 = 0.125
  assert.equal(score(1000, 'basics', false, 'unclear'), 0.125);
});

test('classification: a museum in a historic building is a sight, a café-bakery is food, offices are out', () => {
  assert.equal(classify({ tourism: 'museum', historic: 'building' })?.cat, 'sights');
  assert.equal(classify({ amenity: 'cafe', shop: 'bakery' })?.cat, 'food');
  assert.equal(classify({ office: 'company' }), null);
  assert.equal(classify({ amenity: 'parcel_locker' }), null);
  assert.equal(classify({ shop: 'vacant' }), null);
  assert.equal(classify({ historic: 'memorial', memorial: 'plaque' }), null);
  assert.equal(classify({ historic: 'memorial', memorial: 'plaque', wikidata: 'Q1' })?.cat, 'sights');
});

test('only named places are shown, except toilets and drinking water', () => {
  assert.equal(isShown({ amenity: 'cafe' }), null);
  assert.equal(isShown({ amenity: 'cafe', name: 'Fekete' })?.cat, 'food');
  assert.equal(isShown({ amenity: 'atm', operator: 'OTP Bank' })?.cat, 'services');
  assert.equal(isShown({ amenity: 'toilets' })?.cat, 'basics');
  assert.equal(isShown({ amenity: 'toilets', access: 'private' }), null);
});
