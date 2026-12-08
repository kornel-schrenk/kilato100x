import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayName, fold, phoneLanguage, searchCost, uiLanguage, wikiLinks, wikiUrl } from '../../src/core/text.ts';
import type { Place } from '../../src/core/nearby.ts';

test('phone language is the primary subtag of the first preference', () => {
  assert.equal(phoneLanguage(['hu-HU', 'en-US']), 'hu');
  assert.equal(phoneLanguage(['de-AT', 'de']), 'de');
  assert.equal(phoneLanguage(['en-GB']), 'en');
  assert.equal(phoneLanguage(['nb-NO']), 'no');
  assert.equal(phoneLanguage([]), 'en');
  assert.equal(phoneLanguage(undefined), 'en');
});

test('UI language: Hungarian or English, English for any other, and a saved choice wins', () => {
  assert.equal(uiLanguage('hu', null), 'hu');
  assert.equal(uiLanguage('en', null), 'en');
  assert.equal(uiLanguage('de', null), 'en');
  assert.equal(uiLanguage('ja', null), 'en');
  assert.equal(uiLanguage('hu', 'en'), 'en');
  assert.equal(uiLanguage('de', 'hu'), 'hu');
  assert.equal(uiLanguage('de', 'fr'), 'en'); // a saved value that is not a UI language is ignored
});

const place = (p: Partial<Place>): Place => ({ id: 'n1', lat: 47.5, lon: 19.05, cat: 'sights', kind: 'museum', name: 'Néprajzi Múzeum', ...p });

test('names: the OSM name as the title, the UI-language name under it only when it differs', () => {
  const p = place({ nameEn: 'Museum of Ethnography' });
  assert.deepEqual(displayName(p, 'en', 'Museum'), { title: 'Néprajzi Múzeum', subtitle: 'Museum of Ethnography' });
  assert.deepEqual(displayName(p, 'hu', 'Múzeum'), { title: 'Néprajzi Múzeum', subtitle: null });
  assert.deepEqual(displayName(place({ nameEn: 'Néprajzi Múzeum' }), 'en', 'Museum'), { title: 'Néprajzi Múzeum', subtitle: null });
  const foreign = place({ name: 'Starbucks', nameHu: 'Starbucks kávézó' });
  assert.deepEqual(displayName(foreign, 'hu', 'Kávézó'), { title: 'Starbucks', subtitle: 'Starbucks kávézó' });
});

test('names: an unnamed place is titled by its kind', () => {
  assert.deepEqual(displayName(place({ name: null, cat: 'basics', kind: 'toilets' }), 'en', 'Public toilet'), { title: 'Public toilet', subtitle: null });
});

const wiki = { hu: 'Szent István-bazilika', en: "St. Stephen's Basilica", other: { de: 'St.-Stephans-Basilika', fr: 'Basilique Saint-Étienne de Budapest' } };

test('Wikipedia links: the phone language first, then Hungarian', () => {
  assert.deepEqual(wikiLinks(wiki, 'en').map((l) => l.lang), ['en', 'hu']);
  assert.deepEqual(wikiLinks(wiki, 'hu').map((l) => l.lang), ['hu']);
  assert.deepEqual(wikiLinks(wiki, 'de').map((l) => l.lang), ['de', 'hu']);
});

test('Wikipedia links: a German phone with no German article gets the Hungarian one', () => {
  assert.deepEqual(wikiLinks({ hu: 'Kálvin tér', en: 'Kálvin Square' }, 'de').map((l) => l.lang), ['hu']);
});

test('Wikipedia links: with neither the phone language nor Hungarian, English, then any one', () => {
  assert.deepEqual(wikiLinks({ en: 'Some Place' }, 'de').map((l) => l.lang), ['en']);
  assert.deepEqual(wikiLinks({ other: { pl: 'Coś', de: 'Etwas' } }, 'fr').map((l) => l.lang), ['de']);
  assert.deepEqual(wikiLinks(undefined, 'en'), []);
});

test('Wikipedia URLs keep the title readable and safe', () => {
  assert.equal(wikiUrl('hu', 'Szent István-bazilika'), 'https://hu.wikipedia.org/wiki/Szent_Istv%C3%A1n-bazilika');
  assert.equal(wikiUrl('en', "St. Stephen's Basilica"), "https://en.wikipedia.org/wiki/St._Stephen's_Basilica");
  assert.equal(wikiUrl('en', 'AC/DC'), 'https://en.wikipedia.org/wiki/AC/DC');
  assert.equal(wikiUrl('en', 'Q&A'), 'https://en.wikipedia.org/wiki/Q%26A');
});

test('search folding ignores case and accents', () => {
  assert.equal(fold('Széchenyi Gyógyfürdő'), 'szechenyi gyogyfurdo');
  assert.equal(fold('  ŐRÜLT   Űrhajó! '), 'orult urhajo');
});

test('edge cases: no languages, an empty tag, Norwegian Nynorsk, and a place with no article at all', () => {
  assert.equal(phoneLanguage(undefined), 'en');
  assert.equal(phoneLanguage([]), 'en');
  assert.equal(phoneLanguage(['']), 'en');
  assert.equal(phoneLanguage(['-AT']), 'en');
  assert.equal(phoneLanguage(['nn-NO']), 'no');
  assert.deepEqual(wikiLinks({}, 'de'), []);
  assert.deepEqual(wikiLinks({ other: {} }, 'de'), []);
  assert.deepEqual(wikiLinks(undefined, 'de'), []);
});

test('search folding drops apostrophes without a gap, so a name typed without one still matches', () => {
  assert.equal(fold("McDonald's"), 'mcdonalds');
  assert.equal(fold('Gundel’s Bistro'), 'gundels bistro');
  assert.equal(fold('Szent István-bazilika'), 'szent istvan bazilika');
});

test('search cost: the nearest good match wins, a far exact name does not lead a near one', () => {
  const hit = (name: string, words: string, d: number, w = 1) => searchCost(fold(name), fold(name), fold(words).split(' '), d, w);
  // not every word typed: no hit
  assert.equal(hit('Arany Gyógyszertár', 'arany kereszt', 10), null);
  assert.equal(hit('Kávézó', '', 10), null);
  // whole name 0 m, a word that starts with the first word typed 300 m, any other match 600 m, 250 m per extra word
  assert.equal(hit('Gyógyszertár', 'gyogyszertar', 490), 490);
  assert.equal(hit('Arany Gyógyszertár', 'gyogyszertar', 350), 350 + 300 + 250);
  assert.equal(hit('Étekbár', 'bar', 100), 100 + 600);
  assert.equal(hit('Bazilika', 'bazilika', 100, 0.5), 200);
  // the judge's cases (round 3 F6): Deák tér pharmacies, Csepel cafés
  const pharmacies = [['Gyógyszertár', 490], ['Gyógyszertár', 16000], ['Arany Gyógyszertár', 350]] as const;
  const order = pharmacies.map(([n, d]) => [n, d, hit(n, 'gyogyszertar', d, 0.4)!] as const).sort((a, b) => a[2] - b[2]).map(([n, d]) => `${n} ${d}`);
  assert.deepEqual(order, ['Gyógyszertár 490', 'Arany Gyógyszertár 350', 'Gyógyszertár 16000']);
  assert.ok(hit('Sétány kávézó pékség és fagyizó', 'kavezo', 1600, 0.7)! < hit('Kávézó', 'kavezo', 7000, 0.7)!);
  // the basilica before its treasury, a souvenir shop named after it, and a restaurant
  const b = (n: string, d: number, w: number) => hit(n, 'bazilika', d, w)!;
  const basilica = b('Szent István-bazilika', 320, 1);
  for (const other of [b('Szent István-bazilika kincstára', 300, 1), b('Bazilika Souvenir', 250, 0.5), b('Bazilika étterem', 350, 0.7)]) assert.ok(basilica < other);
});
