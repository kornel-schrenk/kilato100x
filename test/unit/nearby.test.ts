import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearby, score, WEIGHTS, type Place } from '../../src/core/nearby.ts';
import { parseHours, type Local } from '../../src/core/hours.ts';
import { CATEGORIES, classify, isShown, placeTitle } from '../../src/core/categories.ts';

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

// Every tag value the rules name, with the category docs/spec.md puts it in. Written out here, not read from the code,
// so a value dropped from or moved between the rule sets fails a row.
const TABLE: Record<string, Record<string, string>> = {
  sights: {
    'tourism=attraction': '', 'tourism=museum': '', 'tourism=viewpoint': '', 'tourism=artwork': '', 'tourism=gallery': '', 'tourism=zoo': '',
    'tourism=theme_park': '', 'tourism=aquarium': '', 'amenity=place_of_worship': '', 'amenity=fountain': '', 'amenity=monastery': '',
    'amenity=clock': '', 'historic=monument': '', 'historic=memorial': '', 'historic=castle': '', 'historic=building': '',
  },
  food: {
    'amenity=cafe': '', 'amenity=restaurant': '', 'amenity=bar': '', 'amenity=pub': '', 'amenity=fast_food': '', 'amenity=ice_cream': '',
    'amenity=biergarten': '', 'amenity=food_court': '', 'shop=bakery': '', 'shop=pastry': '', 'shop=confectionery': '', 'shop=coffee': '',
    'shop=tea': '', 'shop=chocolate': '',
  },
  culture: {
    'amenity=theatre': '', 'amenity=cinema': '', 'amenity=arts_centre': '', 'amenity=library': '', 'amenity=concert_hall': '',
    'amenity=nightclub': '', 'amenity=public_bath': '', 'amenity=planetarium': '', 'amenity=music_venue': '', 'amenity=community_centre': '',
    'leisure=park': '', 'leisure=garden': '', 'leisure=sports_centre': '', 'leisure=stadium': '', 'leisure=fitness_centre': '',
    'leisure=swimming_pool': '', 'leisure=water_park': '', 'leisure=nature_reserve': '', 'leisure=dance': '', 'leisure=escape_game': '',
    'leisure=bowling_alley': '', 'leisure=amusement_arcade': '',
  },
  health: {
    'amenity=pharmacy': '', 'amenity=doctors': '', 'amenity=dentist': '', 'amenity=clinic': '', 'amenity=hospital': '', 'amenity=veterinary': '',
    'healthcare=physiotherapist': '', 'shop=optician': '', 'shop=medical_supply': '', 'shop=hearing_aids': '',
  },
  stay: { 'tourism=hotel': '', 'tourism=hostel': '', 'tourism=guest_house': '', 'tourism=apartment': '', 'tourism=motel': '' },
  services: {
    'amenity=bank': '', 'amenity=atm': '', 'amenity=post_office': '', 'amenity=bureau_de_change': '', 'amenity=fuel': '', 'amenity=car_wash': '',
    'amenity=police': '', 'amenity=townhall': '', 'amenity=courthouse': '', 'amenity=bicycle_rental': '', 'amenity=car_rental': '',
    'amenity=internet_cafe': '', 'amenity=driving_school': '', 'amenity=language_school': '', 'amenity=childcare': '', 'amenity=kindergarten': '',
    'shop=hairdresser': '', 'shop=beauty': '', 'shop=laundry': '', 'shop=dry_cleaning': '', 'shop=copyshop': '', 'shop=travel_agency': '',
    'shop=tailor': '', 'shop=shoe_repair': '', 'shop=massage': '', 'shop=tattoo': '', 'shop=funeral_directors': '', 'shop=pawnbroker': '',
    'shop=rental': '', 'shop=locksmith': '', 'shop=key_cutter': '', 'shop=photo': '', 'shop=repair': '', 'shop=mobile_phone_repair': '',
    'shop=cosmetics_service': '', 'shop=nail_salon': '', 'shop=ticket': '', 'shop=lottery': '', 'shop=money_lender': '',
    'craft=shoemaker': '', 'craft=tailor': '', 'craft=key_cutter': '', 'craft=watchmaker': '', 'craft=jeweller': '', 'craft=photographer': '',
    'craft=upholsterer': '', 'craft=locksmith': '', 'craft=goldsmith': '', 'craft=bookbinder': '', 'craft=dressmaker': '', 'craft=clockmaker': '',
    'craft=brewery': '', 'craft=confectionery': '', 'craft=winery': '',
  },
  shops: { 'amenity=marketplace': '', 'shop=books': '', 'shop=clothes': '', 'shop=supermarket': '', 'shop=florist': '' },
  basics: { 'amenity=toilets': '', 'amenity=drinking_water': '' },
};
const LEFT_OUT = [
  'historic=no', 'historic=yes', 'historic=boundary_stone', 'historic=milestone', 'historic=district', 'historic=tomb',
  'shop=no', 'shop=vacant', 'shop=disused', 'shop=yes_but_closed', 'shop=closed', 'healthcare=yes', 'amenity=parcel_locker', 'office=company',
  'leisure=park access=private', 'leisure=swimming_pool access=no', 'amenity=toilets access=private', 'amenity=drinking_water access=no',
  'amenity=cafe disused=yes', 'tourism=museum abandoned=yes', 'historic=wayside_cross', 'historic=wayside_shrine',
  'historic=memorial memorial=plaque', 'historic=memorial memorial=stolperstein', 'historic=memorial memorial=blue_plaque',
];
const tagsOf = (s: string) => Object.fromEntries(s.split(' ').map((kv) => kv.split('=')));

test('classification: every tag value the rules name lands in its category, with its value as the kind', () => {
  for (const [cat, rows] of Object.entries(TABLE)) {
    for (const row of Object.keys(rows)) {
      const tags = tagsOf(row);
      assert.deepEqual(classify(tags), { cat, kind: row.split('=')[1] }, row);
    }
  }
});

test('classification: what stays out', () => {
  for (const row of LEFT_OUT) assert.equal(classify(tagsOf(row)), null, row);
  // A memorial plaque or wayside cross with a Wikipedia or Wikidata tag is a sight after all.
  assert.equal(classify(tagsOf('historic=wayside_cross wikipedia=hu:X'))?.cat, 'sights');
  assert.equal(classify(tagsOf('historic=memorial memorial=stolperstein wikidata=Q1'))?.cat, 'sights');
  // healthcare only counts on its own, not beside a shop or amenity that decides first
  assert.deepEqual(classify(tagsOf('healthcare=pharmacy shop=chemist')), { cat: 'shops', kind: 'chemist' });
});

test('the chip order and every category weight from docs/spec.md', () => {
  assert.deepEqual([...CATEGORIES], ['sights', 'food', 'shops', 'services', 'culture', 'health', 'stay', 'basics']);
  const spec = { sights: 1, culture: 0.8, food: 0.7, shops: 0.5, health: 0.4, services: 0.35, stay: 0.3, basics: 0.25 } as const;
  for (const [cat, w] of Object.entries(spec)) {
    // At 1000 m with no article and closed, only the category counts: 0.20 times its weight.
    assert.ok(Math.abs(score(1000, cat as keyof typeof spec, false, 'closed') - 0.2 * w) < 1e-12, cat);
  }
  // Open counts 1, unclear and unknown half, closed nothing: a sight at 1000 m with no article.
  assert.ok(Math.abs(score(1000, 'sights', false, 'open') - 0.35) < 1e-12);
  assert.ok(Math.abs(score(1000, 'sights', false, 'unclear') - 0.275) < 1e-12);
  assert.ok(Math.abs(score(1000, 'sights', false, null) - 0.275) < 1e-12);
});

test('titles: the name, else the brand, else an ATM operator; trimmed', () => {
  const food = { cat: 'food', kind: 'cafe' } as const;
  assert.equal(placeTitle({ name: '  Fekete ' }, food), 'Fekete');
  assert.equal(placeTitle({ brand: ' Costa ' }, food), 'Costa');
  assert.equal(placeTitle({ name: ' ', brand: 'Costa' }, food), 'Costa');
  assert.equal(placeTitle({ operator: 'OTP Bank' }, food), null);
  assert.equal(placeTitle({ operator: ' OTP Bank ' }, { cat: 'services', kind: 'atm' }), 'OTP Bank');
});

test('a notable place (an article with no OSM place) weighs as much as a shop, not as a sight', () => {
  // At 1000 m, no article, closed: only the category counts, 0.20 times 0.5.
  assert.equal(score(1000, 'sights', false, 'closed', 'notable'), 0.1);
  assert.equal(score(1000, 'sights', false, 'closed', 'monument'), 0.2);
  // With an article at 300 m and no hours: 0.40 · 0.7 + 0.25 + 0.20 · 0.5 + 0.15 · 0.5 = 0.705; an OSM sight there scores 0.805.
  assert.equal(score(300, 'sights', true, null, 'notable'), 0.705);
  assert.equal(score(300, 'sights', true, null, 'museum'), 0.805);
  const places = [mk('notable', 100, { cat: 'sights', kind: 'notable', wiki: { hu: 'Cég' } }), mk('museum', 300, { cat: 'sights', kind: 'museum', wiki: { hu: 'Múzeum' } })];
  assert.deepEqual(nearby(places, C, new Set(), 'relevant', TUE_NOON).map((r) => r.place.id), ['museum', 'notable']);
});
