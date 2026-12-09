// Geotagged Wikipedia articles in Budapest, from the Hungarian and English Wikipedia, with their links to other languages.
//
// Polite by design: one request at a time, `maxlag`, a User-Agent that names the tool, a 30 s timeout per request,
// up to six tries with long waits when Wikipedia says it is busy, and a 30-minute limit for the whole step (raised
// from 20 when the Wikidata class questions were added).
// Every answer is cached on disk by URL, so a rebuild in the same week reuses it, and tests replay recorded answers.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Box } from '../src/core/geo.ts';

export type Fetcher = (url: string) => Promise<unknown>;

const USER_AGENT = process.env.KILATO_UA || 'Kilato-data-builder/0.1 (weekly build of a static map page; one request at a time)';

class Retryable extends Error {
  waitMs?: number;
}

// GeoSearch runs on Wikipedia's search cluster, which answers "too busy" or HTTP 429 to clients that ask quickly.
// Measured on 2026-12-08: 17 requests 100 ms apart passed, then the cluster refused, and it kept refusing at 1.2 s apart.
// So search requests wait 4 s, other requests 0.2 s, and a refusal waits at least as long as its Retry-After header says.
// Wikidata answered HTTP 429 five times in 51 requests 0.2 s apart (2026-12-09), each costing 30 to 47 s, so its
// requests wait 1 s.
const PAUSE_MS = { search: 4000, other: 200, wikidata: 1000 };
const BACKOFF_MS = [10_000, 30_000, 60_000, 120_000, 240_000, 300_000];

// The whole Wikipedia step gives up after 30 minutes: about 13 on this Pi for the articles, and about 5 for what
// Wikidata says each leftover article is. A failed weekly build publishes nothing, so the page keeps last week's data
// and, after 10 days, says the rebuild may have stalled.
export const WIKI_DEADLINE_MS = 30 * 60_000;

// `waits` exists for the tests, which cannot sit through real pauses: they pass short ones.
export type Waits = { pause: { search: number; other: number; wikidata?: number }; backoff: number[] };

export function cachedFetcher(cacheDir: string, opts: { offline?: boolean; log?: (s: string) => void; deadlineMs?: number; waits?: Waits } = {}): Fetcher & { stats: { hits: number; fetched: number } } {
  mkdirSync(cacheDir, { recursive: true });
  const stats = { hits: 0, fetched: 0 };
  const pause = opts.waits?.pause ?? PAUSE_MS;
  const backoff = opts.waits?.backoff ?? BACKOFF_MS;
  const giveUpAt = Date.now() + (opts.deadlineMs ?? WIKI_DEADLINE_MS);
  const late = () => { if (Date.now() > giveUpAt) throw new Error(`Wikipedia step over ${Math.round((opts.deadlineMs ?? WIKI_DEADLINE_MS) / 60_000)} minutes; giving up`); };
  const fn = async (url: string) => {
    const file = join(cacheDir, createHash('sha1').update(url).digest('hex') + '.json');
    if (existsSync(file)) {
      stats.hits++;
      return JSON.parse(readFileSync(file, 'utf8'));
    }
    if (opts.offline) throw new Error(`not in the recorded answers: ${url}`);
    const isSearch = url.includes('list=geosearch');
    let lastErr: unknown;
    for (let attempt = 0; attempt <= backoff.length; attempt++) {
      late();
      try {
        const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, 'Api-User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
        if (res.status === 429 || res.status >= 500) {
          const err = new Retryable(`HTTP ${res.status}`);
          const ra = Number(res.headers.get('retry-after'));
          if (ra > 0) err.waitMs = ra * 1000;
          throw err;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        const json = (await res.json()) as { error?: { code?: string; info?: string } };
        const code = json.error?.code;
        if (code === 'maxlag' || code === 'cirrussearch-too-busy-error' || code === 'ratelimited') throw new Retryable(code);
        if (json.error) throw new Error(`API error ${code}: ${json.error.info}`);
        writeFileSync(file, JSON.stringify(json));
        stats.fetched++;
        await sleep(isSearch ? pause.search : url.includes('wikidata.org') ? (pause.wikidata ?? pause.other) : pause.other);
        return json;
      } catch (e) {
        lastErr = e;
        const retryable = e instanceof Retryable || (e as Error).name === 'TimeoutError' || (e as Error).name === 'TypeError';
        if (!retryable || attempt === backoff.length) break;
        const wait = Math.min(Math.max((e as Retryable).waitMs ?? 0, backoff[attempt]), Math.max(0, giveUpAt - Date.now()));
        opts.log?.(`waiting ${wait / 1000} s after ${(e as Error).message}`);
        await sleep(wait);
      }
    }
    throw lastErr;
  };
  return Object.assign(fn, { stats });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const api = (lang: string, params: Record<string, string>) =>
  `https://${lang}.wikipedia.org/w/api.php?` + new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params }).toString();

export type Article = { lang: string; pageid: number; title: string; lat: number; lon: number; type?: string; dim?: number };

// Coordinates of whole areas (a district, the city, the river) are not places to walk to.
const SKIP_TYPES = new Set(['country', 'state', 'adm1st', 'adm2nd', 'adm3rd', 'city', 'river', 'waterbody', 'forest', 'glacier']);
const MAX_DIM_M = 3000;

/**
 * Every primary-coordinate article in the box, splitting the box into quarters while a query comes back full.
 * Articles about whole areas are left out; their "lang:Title" goes into `skipped`, so the join can leave out the same
 * subject when it arrives through another language's article that carries no type.
 */
export async function geosearchBox(fetchJson: Fetcher, lang: string, box: Box, log: (s: string) => void = () => {}, skipped?: Set<string>): Promise<Article[]> {
  const found = new Map<number, Article>();
  const queue: Box[] = [];
  // Start from cells of about 11 by 11 km (the API accepts boxes up to 20 by 20 km), and split the full ones.
  const stepLat = 0.1, stepLon = 0.15;
  for (let s = box.south; s < box.north; s += stepLat)
    for (let w = box.west; w < box.east; w += stepLon)
      queue.push({ south: s, west: w, north: Math.min(box.north, s + stepLat), east: Math.min(box.east, w + stepLon) });
  let requests = 0;
  while (queue.length) {
    const b = queue.shift()!;
    const url = api(lang, {
      action: 'query', list: 'geosearch', gsbbox: `${b.north.toFixed(5)}|${b.west.toFixed(5)}|${b.south.toFixed(5)}|${b.east.toFixed(5)}`,
      gslimit: '500', gsprimary: 'primary', gsnamespace: '0', gsprop: 'type|dim',
    });
    const json = (await fetchJson(url)) as { query?: { geosearch?: { pageid: number; title: string; lat: number; lon: number; type?: string; dim?: number }[] } };
    requests++;
    const rows = json.query?.geosearch ?? [];
    if (rows.length >= 500) {
      const midLat = (b.south + b.north) / 2, midLon = (b.west + b.east) / 2;
      queue.push(
        { south: b.south, west: b.west, north: midLat, east: midLon }, { south: b.south, west: midLon, north: midLat, east: b.east },
        { south: midLat, west: b.west, north: b.north, east: midLon }, { south: midLat, west: midLon, north: b.north, east: b.east },
      );
      continue;
    }
    for (const r of rows) {
      if ((r.type && SKIP_TYPES.has(r.type)) || (r.dim && r.dim > MAX_DIM_M)) { skipped?.add(`${lang}:${r.title}`); continue; }
      found.set(r.pageid, { lang, pageid: r.pageid, title: r.title, lat: r.lat, lon: r.lon, type: r.type, dim: r.dim });
    }
  }
  log(`${lang}: ${found.size} articles from ${requests} geosearch requests`);
  return [...found.values()];
}

export type PageInfo = { qid?: string; links: Record<string, string> };

/** Wikidata id and links to other language editions, for page ids of one wiki, 50 at a time. */
export async function pageInfo(fetchJson: Fetcher, lang: string, pageids: number[]): Promise<Map<number, PageInfo>> {
  const out = new Map<number, PageInfo>();
  for (let i = 0; i < pageids.length; i += 50) {
    const batch = pageids.slice(i, i + 50);
    let cont: Record<string, string> = {};
    for (let guard = 0; guard < 50; guard++) {
      const url = api(lang, { action: 'query', pageids: batch.join('|'), prop: 'pageprops|langlinks', ppprop: 'wikibase_item', lllimit: 'max', ...cont });
      const json = (await fetchJson(url)) as {
        query?: { pages?: { pageid: number; pageprops?: { wikibase_item?: string }; langlinks?: { lang: string; title: string }[] }[] };
        continue?: Record<string, string>;
      };
      for (const p of json.query?.pages ?? []) {
        const info = out.get(p.pageid) ?? { links: {} };
        if (p.pageprops?.wikibase_item) info.qid = p.pageprops.wikibase_item;
        for (const l of p.langlinks ?? []) info.links[l.lang] = l.title;
        out.set(p.pageid, info);
      }
      if (!json.continue) break;
      cont = json.continue;
    }
  }
  return out;
}

/** Wikipedia titles by language for Wikidata items (from OSM `wikidata` tags), 50 at a time. */
export async function sitelinks(fetchJson: Fetcher, qids: string[]): Promise<Map<string, Record<string, string>>> {
  const out = new Map<string, Record<string, string>>();
  for (let i = 0; i < qids.length; i += 50) {
    const batch = qids.slice(i, i + 50);
    const url = 'https://www.wikidata.org/w/api.php?' + new URLSearchParams({ action: 'wbgetentities', format: 'json', formatversion: '2', maxlag: '5', ids: batch.join('|'), props: 'sitelinks' }).toString();
    const json = (await fetchJson(url)) as { entities?: Record<string, { sitelinks?: Record<string, { site: string; title: string }> }> };
    for (const [qid, ent] of Object.entries(json.entities ?? {})) {
      const titles: Record<string, string> = {};
      for (const s of Object.values(ent.sitelinks ?? {})) {
        const m = /^([a-z_]+)wiki$/.exec(s.site);
        if (m && !['commons', 'species', 'meta', 'sources', 'wikidata', 'mediawiki', 'outreach', 'incubator', 'wikimania', 'test', 'test2'].includes(m[1])) titles[m[1].replace(/_/g, '-')] = s.title;
      }
      out.set(qid, titles);
    }
  }
  return out;
}

/** Page ids and info for titles of one wiki (from OSM `wikipedia` tags with no Wikidata id), 50 at a time. */
export async function titleInfo(fetchJson: Fetcher, lang: string, titles: string[]): Promise<Map<string, PageInfo & { title: string }>> {
  const out = new Map<string, PageInfo & { title: string }>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    let cont: Record<string, string> = {};
    // Kept across continued answers, so a page in a later answer is still filed under the title that was asked.
    const alias = new Map<string, string>();
    for (let guard = 0; guard < 50; guard++) {
      const url = api(lang, { action: 'query', titles: batch.join('|'), redirects: '1', prop: 'pageprops|langlinks', ppprop: 'wikibase_item', lllimit: 'max', ...cont });
      const json = (await fetchJson(url)) as {
        query?: { pages?: { title: string; missing?: boolean; pageprops?: { wikibase_item?: string }; langlinks?: { lang: string; title: string }[] }[]; redirects?: { from: string; to: string }[]; normalized?: { from: string; to: string }[] };
        continue?: Record<string, string>;
      };
      for (const r of [...(json.query?.normalized ?? []), ...(json.query?.redirects ?? [])]) alias.set(r.to, r.from);
      for (const p of json.query?.pages ?? []) {
        if (p.missing) continue;
        let asked = p.title;
        for (let k = 0; k < 3 && alias.has(asked); k++) asked = alias.get(asked)!;
        const info = out.get(asked) ?? { title: p.title, links: {} };
        if (p.pageprops?.wikibase_item) info.qid = p.pageprops.wikibase_item;
        for (const l of p.langlinks ?? []) info.links[l.lang] = l.title;
        out.set(asked, info);
      }
      if (!json.continue) break;
      cont = json.continue;
    }
  }
  return out;
}

type Claims = Record<string, { mainsnak?: { datavalue?: { value?: { id?: string } } } }[]>;

/** One Wikidata property's item values for each id, 50 ids a request. Ids with no such claim map to []. */
async function itemClaims(fetchJson: Fetcher, ids: string[], prop: string): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const sorted = [...new Set(ids)].sort();
  for (let i = 0; i < sorted.length; i += 50) {
    const batch = sorted.slice(i, i + 50);
    const url = 'https://www.wikidata.org/w/api.php?' + new URLSearchParams({ action: 'wbgetentities', format: 'json', formatversion: '2', maxlag: '5', ids: batch.join('|'), props: 'claims' }).toString();
    const json = (await fetchJson(url)) as { entities?: Record<string, { claims?: Claims }> };
    for (const id of batch) {
      const claims = json.entities?.[id]?.claims?.[prop] ?? [];
      out.set(id, claims.map((c) => c.mainsnak?.datavalue?.value?.id).filter((x): x is string => !!x));
    }
  }
  return out;
}

export type Classes = {
  /** Wikidata item -> what it is an instance of (P31). */
  instanceOf: Map<string, string[]>;
  /** Class -> the classes it is a subclass of (P279), for every class met within `depth` steps up. */
  parents: Map<string, string[]>;
};

/**
 * What each Wikidata item is: its P31 classes and their P279 parents, `depth` levels up. A level is one request per 50
 * new classes, so the cost is bounded: about 21 requests for 1,000 items, and a few per level after that.
 */
export async function classes(fetchJson: Fetcher, qids: string[], depth = 4): Promise<Classes> {
  const instanceOf = await itemClaims(fetchJson, qids, 'P31');
  const parents = new Map<string, string[]>();
  let level = [...new Set([...instanceOf.values()].flat())];
  for (let d = 0; d < depth && level.length; d++) {
    const got = await itemClaims(fetchJson, level.filter((c) => !parents.has(c)), 'P279');
    for (const [c, ps] of got) parents.set(c, ps);
    level = [...new Set([...got.values()].flat())].filter((c) => !parents.has(c));
  }
  return { instanceOf, parents };
}
