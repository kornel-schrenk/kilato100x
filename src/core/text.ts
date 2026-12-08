// Languages, names and Wikipedia links. Pure functions.

import type { Place, WikiRef } from './nearby.ts';

export type UiLang = 'hu' | 'en';

/** The phone's language: the primary subtag of the first preferred language, lower case ("de-AT" -> "de"). */
export function phoneLanguage(languages: readonly string[] | undefined): string {
  const first = (languages?.[0] ?? 'en').toLowerCase();
  const primary = first.split(/[-_]/)[0] || 'en';
  return primary === 'nb' || primary === 'nn' ? 'no' : primary; // Norwegian Wikipedia is "no"
}

/** The UI language: a choice the user made in the page wins; otherwise Hungarian for a Hungarian phone and English for any other. */
export function uiLanguage(phoneLang: string, saved: string | null | undefined): UiLang {
  if (saved === 'hu' || saved === 'en') return saved;
  return phoneLang === 'hu' ? 'hu' : 'en';
}

/**
 * Title and subtitle of a place. The title is the name exactly as OpenStreetMap has it, so it matches the street sign.
 * The subtitle is the name in the UI language, only when OSM knows it and it differs from the title.
 * A place with no name (toilets, drinking water) gets its kind label as the title.
 */
export function displayName(p: Place, ui: UiLang, kindLabel: string): { title: string; subtitle: string | null } {
  const title = p.name ?? kindLabel;
  const alt = ui === 'en' ? p.nameEn : p.nameHu;
  return { title, subtitle: alt && p.name && alt !== p.name ? alt : null };
}

export type WikiLink = { lang: string; title: string; url: string };

export function wikiUrl(lang: string, title: string): string {
  return `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%2F/g, '/').replace(/%3A/g, ':')}`;
}

function titleIn(w: WikiRef, lang: string): string | undefined {
  if (lang === 'hu') return w.hu;
  if (lang === 'en') return w.en;
  return w.other?.[lang];
}

/**
 * Wikipedia links in the order the spec gives: the article in the phone's language first when it exists, then the Hungarian one.
 * When neither exists, the English one, and failing that any one, so a place that has an article never hides it.
 */
export function wikiLinks(w: WikiRef | undefined, phoneLang: string): WikiLink[] {
  if (!w) return [];
  const out: WikiLink[] = [];
  const add = (lang: string) => {
    const t = titleIn(w, lang);
    if (t && !out.some((l) => l.lang === lang)) out.push({ lang, title: t, url: wikiUrl(lang, t) });
  };
  add(phoneLang);
  add('hu');
  if (!out.length) add('en');
  if (!out.length && w.other) {
    const first = Object.keys(w.other).sort()[0];
    if (first) add(first);
  }
  return out;
}

/**
 * Folds case and Hungarian accents for name search: "Széchenyi" and "szechenyi" match. Apostrophes go without a gap,
 * so "mcdonalds" finds "McDonald's"; other punctuation splits words.
 */
export function fold(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’ʼ`´]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** How much worse than a whole-name match a name with a word starting with the first word typed (300 m), or any match (600 m), is. */
export const MATCH_PENALTY_M = [0, 300, 600] as const;
/** Each word of the name beyond the words typed counts as this many metres farther. */
export const EXTRA_WORD_M = 250;

/**
 * The cost of a search hit, lower first, or null when the name does not match every word typed. `folded` is the folded
 * name and second name together, `name` the folded name alone, `words` the folded words typed. The cost is metres: the
 * distance, plus a penalty for a looser match and for each extra word of the name, divided by the category weight of
 * "most relevant". So the nearest good match wins, and a far place with the exact name does not lead a near one.
 */
export function searchCost(folded: string, name: string, typed: readonly string[], distance: number, weight: number): number | null {
  const words = typed.filter(Boolean);
  if (!words.length || !words.every((w) => folded.includes(w))) return null;
  const rank = name === words.join(' ') ? 0 : folded.split(' ').some((x) => x.startsWith(words[0])) ? 1 : 2;
  const extra = Math.max(0, name.split(' ').length - words.length);
  return (distance + MATCH_PENALTY_M[rank] + EXTRA_WORD_M * extra) / weight;
}
