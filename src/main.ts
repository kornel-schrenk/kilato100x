import '@fontsource/jost/600.css';
import '@fontsource/jost/800.css';
import 'leaflet/dist/leaflet.css';
import './styles.css';
import L from 'leaflet';
import { CATEGORIES, type Category } from './core/categories.ts';
import { DATA_VERSION, fromRecord, type CellFile, type Meta, type SearchRow } from './core/data.ts';
import { distanceM, RADIUS_M, roundDistance, type LatLon } from './core/geo.ts';
import { budapestLocal, formatMinutes, parseHours, type HoursStatus } from './core/hours.ts';
import { FEATURES } from './features/index.ts';
import { initialList, listOf, loadCell as markLoaded, moveTo, neededCells, setNow, setOrder, toggleCategory, type ListState, type World } from './core/listing.ts';
import type { FeatureCtx } from './features/api.ts';
import { CATEGORY_WEIGHT, hasWiki, type Order, type Place, type Row } from './core/nearby.ts';
import { displayName, fold, phoneLanguage, uiLanguage, wikiLinks, type UiLang } from './core/text.ts';
import { kindLabel, STRINGS } from './i18n.ts';
import { CATEGORY_COLOR, categoryIcon, ICON, SCENE, TOWER } from './icons.ts';

// ---------- state ----------

const DEAK_TER: LatLon = { lat: 47.4979, lon: 19.054 };
const MIN_UPDATE_MS = 2000; // the list is rebuilt at most this often while walking
const FEATURED_ON_MAP = 40; // full markers on a crowded map: the first rows of the list
const PAGE = 60; // rows rendered per batch
const STALE_DAYS = 10;
const LANG_KEY = 'kilato.lang';

type GpsStatus = 'idle' | 'locating' | 'ok' | 'denied' | 'unavailable';
type Mode = 'gps' | 'manual' | 'none';

const phoneLang = phoneLanguage(navigator.languages?.length ? navigator.languages : [navigator.language]);
const savedLang = (() => { try { return localStorage.getItem(LANG_KEY); } catch { return null; } })();

const state = {
  ui: uiLanguage(phoneLang, savedLang) as UiLang,
  meta: null as Meta | null,
  mode: 'none' as Mode,
  gps: 'idle' as GpsStatus,
  lastFix: null as LatLon | null,
  // The center, the categories, the order, the clock and the loaded cells live in `list` and change only through the
  // steps in src/core/listing.ts, which verify/nearby-check.mjs explores. These read them.
  get center(): LatLon | null { return list.center; },
  get outside(): boolean { return list.outside; },
  get active(): ReadonlySet<Category> { return new Set(list.active); },
  get order(): Order { return list.order; },
  selected: null as string | null,
  baseRows: [] as Row[], // in the circle, after the category chips and the order
  rows: [] as Row[], // what the list and the map show: baseRows after the optional features
  counts: {} as Record<Category, number>,
  shown: PAGE,
  loadError: false,
};

let list: ListState = initialList(budapestLocal(new Date()));
const cells = new Map<string, Place[]>();
/** What the list steps read: the city boundary and the places of each loaded cell. */
const world = (): World => ({ boundary: state.meta?.boundary ?? [], cell: (key) => cells.get(key) ?? [] });
const pending = new Map<string, Promise<void>>();
const t = () => STRINGS[state.ui];

// ---------- DOM ----------

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

document.body.innerHTML = `
<div class="app" data-state="intro">
  <header class="bar">
    <div class="brand">${TOWER}<span class="word">Kilátó</span></div>
    <div class="bar-actions">
      <button class="round" id="btn-search" type="button">${ICON.search}<span class="sr"></span></button>
      <button class="round lang" id="btn-lang" type="button"></button>
      <button class="round" id="btn-about" type="button">${ICON.info}<span class="sr"></span></button>
    </div>
  </header>
  <section class="mapwrap">
    <div id="map"></div>
    <div class="crosshair" aria-hidden="true"></div>
    <div class="map-note" hidden><p></p><button type="button" class="pill" id="btn-me">${ICON.locate}<span></span></button></div>
  </section>
  <section class="panel" aria-live="polite">
    <div class="stripe" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="intro" id="intro">
      <div class="scene-wrap">${SCENE}</div>
      <h1></h1>
      <p class="lead"></p>
      <button class="cta" id="btn-start" type="button"></button>
      <button class="link" id="btn-skip" type="button"></button>
    </div>
    <div class="results" id="results" hidden>
      <div class="summary">
        <b class="count" id="count">0</b>
        <div class="order" role="radiogroup">
          <button type="button" role="radio" data-order="nearest"></button>
          <button type="button" role="radio" data-order="relevant"></button>
        </div>
        <p class="caption" id="count-label"></p>
      </div>
      <div class="chiprow">
        <div class="lead-tools" id="lead-tools" hidden></div>
        <div class="chips" id="chips" role="group"></div>
      </div>
      <div class="chips tools" id="tools" role="group" hidden></div>
      <p class="notice stale" id="stale" hidden></p>
      <p class="notice" id="notice" hidden></p>
      <ol class="list" id="list"></ol>
      <div class="more" id="more"></div>
      <footer class="foot">
        <p id="age"></p>
        <p class="credits">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://www.wikipedia.org/" target="_blank" rel="noopener">Wikipedia</a> · <button type="button" class="link" id="btn-about2"></button></p>
      </footer>
    </div>
  </section>
  <aside class="sheet" id="detail" hidden></aside>
  <aside class="overlay" id="search" hidden>
    <div class="overlay-inner">
      <div class="search-head">
        <input id="q" type="search" autocomplete="off" enterkeyhint="search">
        <button class="round" id="btn-search-close" type="button">${ICON.close}<span class="sr"></span></button>
      </div>
      <p class="hint" id="search-hint"></p>
      <ol class="list results-list" id="search-results"></ol>
    </div>
  </aside>
  <aside class="overlay" id="about" hidden><div class="overlay-inner about" id="about-inner"></div></aside>
</div>`;

const app = $('.app');

// ---------- map ----------

const map = L.map('map', { zoomControl: false, attributionControl: true }).setView([DEAK_TER.lat, DEAK_TER.lon], 13);
// OpenStreetMap's own tiles, within the tile usage policy (https://operations.osmfoundation.org/policies/tiles/):
// attribution on the map, the browser's normal Referer, zoom no deeper than 19, no prefetching and no offline copies.
// Leaflet asks only for tiles in view (plus its default buffer of tiles already shown), and there is no service worker.
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
  referrerPolicy: 'strict-origin-when-cross-origin',
} as L.TileLayerOptions).addTo(map);
map.attributionControl.setPrefix(false);

// Leaflet's canvas draws at 2x on every high-density screen; a 3x phone then shows soft dots. This renderer draws at the
// screen's own density (up to 3x), and without padding, so the canvas is exactly the map's box.
const SharpCanvas = L.Canvas.extend({
  _update(this: any) {
    if (this._map._animatingZoom && this._bounds) return;
    (L.Renderer.prototype as any)._update.call(this);
    const b = this._bounds, el = this._container as HTMLCanvasElement, size = b.getSize();
    const m = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    L.DomUtil.setPosition(el, b.min);
    el.width = Math.round(m * size.x);
    el.height = Math.round(m * size.y);
    el.style.width = `${size.x}px`;
    el.style.height = `${size.y}px`;
    this._ctx.setTransform(m, 0, 0, m, 0, 0);
    this._ctx.translate(-b.min.x, -b.min.y);
    this.fire('update');
  },
});
const dots = new (SharpCanvas as any)({ padding: 0, tolerance: 6 }) as L.Canvas;
const markerLayer = L.layerGroup().addTo(map);
const markers = new Map<string, L.CircleMarker>();
let ring: L.Circle | null = null;
let meMarker: L.Marker | null = null;

// The map's box changes size between the start screen and the results, and on rotation: tell Leaflet every time.
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(document.querySelector('.mapwrap')!);

function enterResults() {
  if (app.dataset.state === 'results') return;
  app.dataset.state = 'results';
  $('#intro').hidden = true;
  $('#results').hidden = false;
  map.invalidateSize({ pan: false });
}

// The map draws with the same colours as the page: read once from the CSS tokens in styles.css.
const css = getComputedStyle(document.documentElement);
const TOKEN = Object.fromEntries(['teal', 'sun', 'panel', 'ink'].map((k) => [k, css.getPropertyValue(`--${k}`).trim()])) as Record<'teal' | 'sun' | 'panel' | 'ink', string>;

const meIcon = L.divIcon({ className: 'me', html: '<i></i><b></b>', iconSize: [28, 28], iconAnchor: [14, 14] });

function drawMap() {
  const c = state.center;
  if (!c) return;
  if (!ring) ring = L.circle([c.lat, c.lon], { radius: RADIUS_M, interactive: false, color: TOKEN.teal, weight: 3, dashArray: '2 9', lineCap: 'round', fillColor: TOKEN.sun, fillOpacity: 0.07 }).addTo(map);
  else ring.setLatLng([c.lat, c.lon]);
  if (state.mode === 'gps' && state.lastFix) {
    if (!meMarker) meMarker = L.marker([state.lastFix.lat, state.lastFix.lon], { icon: meIcon, interactive: false, keyboard: false }).addTo(map);
    else meMarker.setLatLng([state.lastFix.lat, state.lastFix.lon]);
  }
  // The map shows the same places as the list: every place in the circle that the filters let through.
  // Where they would pile up (Deák tér has over 3,000), every place is a small dot and only the top of the list gets a
  // full marker, so the map reads as "this many, and these first" instead of a heap.
  const rows = state.rows;
  const ringPx = map.latLngToLayerPoint([c.lat + RADIUS_M / 111195, c.lon]).distanceTo(map.latLngToLayerPoint([c.lat, c.lon]));
  const dense = rows.length * Math.PI * 7 * 7 > 0.35 * Math.PI * ringPx * ringPx;
  const featured = dense ? Math.min(state.shown, FEATURED_ON_MAP) : rows.length;
  // Small dots are sized so that together they cover about a fifth of the circle: 1 px on a 360-wide phone at Deák tér,
  // 2.2 px where there is room. Below that the street grid disappears under them.
  const dotR = Math.max(1, Math.min(2.2, Math.sqrt((0.2 * ringPx * ringPx) / Math.max(1, rows.length))));
  const keep = new Set<string>();
  rows.forEach((row, i) => {
    const p = row.place;
    keep.add(p.id);
    const sel = p.id === state.selected;
    let m = markers.get(p.id);
    if (!m) {
      // bubblingMouseEvents off: a tap on a place opens it and never reaches the map, which would close it again
      // (following the phone) or move the spot onto the tap (pick-a-spot).
      m = L.circleMarker([p.lat, p.lon], { renderer: dots, radius: 5, weight: 1.5, color: TOKEN.panel, fillColor: CATEGORY_COLOR[p.cat], fillOpacity: 1, bubblingMouseEvents: false });
      m.on('click', () => select(p.id, true));
      m.addTo(markerLayer);
      markers.set(p.id, m);
    }
    const big = i < featured;
    if (sel) m.setStyle({ radius: 11, weight: 4, color: TOKEN.ink, fillOpacity: 1 });
    else if (big) m.setStyle({ radius: hasWiki(p) ? 6.5 : 5, weight: 1.5, color: TOKEN.panel, fillOpacity: 1 });
    else m.setStyle({ radius: dotR, weight: 0, fillOpacity: 0.8 });
  });
  // Drawing order: small dots at the back, then the top of the list from the last to the first, then the chosen place.
  if (dense) for (let i = featured - 1; i >= 0; i--) markers.get(rows[i].place.id)?.bringToFront();
  if (state.selected) markers.get(state.selected)?.bringToFront();
  for (const [id, m] of markers) if (!keep.has(id)) { markerLayer.removeLayer(m); markers.delete(id); }
}

// ---------- data ----------

const dataUrl = (path: string) => new URL(`data/${path}`, document.baseURI).toString();

async function loadMeta() {
  const res = await fetch(dataUrl('meta.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`meta ${res.status}`);
  const meta = (await res.json()) as Meta;
  // Data of another version means this copy of the page is older (or newer) than the files: reloading fetches the match.
  if (meta.v !== DATA_VERSION) { dataMismatch = true; throw new Error(`data version ${meta.v}, page reads ${DATA_VERSION}`); }
  state.meta = meta;
}

function loadCell(key: string): Promise<void> {
  if (cells.has(key)) return Promise.resolve();
  if (!state.meta?.cells[key]) { cells.set(key, []); return Promise.resolve(); }
  let p = pending.get(key);
  if (!p) {
    // The request names a grid cell of about 1 km, never the position itself.
    p = fetch(dataUrl(`cells/${key}.json`))
      .then((r) => { if (!r.ok) throw new Error(`cell ${key} ${r.status}`); return r.json() as Promise<CellFile>; })
      .then((f) => { cells.set(key, f.places.map((rec) => { const pl = fromRecord(rec); if (pl.hours) pl.parsed = parseHours(pl.hours); return pl; })); })
      .finally(() => pending.delete(key));
    pending.set(key, p);
  }
  return p;
}

// ---------- the list ----------

let lastBuild = 0;
let buildTimer: number | undefined;

function scheduleBuild(force = false) {
  const wait = force ? 0 : Math.max(0, MIN_UPDATE_MS - (Date.now() - lastBuild));
  clearTimeout(buildTimer);
  buildTimer = window.setTimeout(build, wait);
}

async function build() {
  if (!list.center || !state.meta) return;
  list = moveTo(list, list.center, world(), true); // the boundary may have arrived after the fix
  const c = list.center!;
  if (list.outside) { state.rows = []; renderResults(); drawMap(); return; }
  const keys = neededCells(list);
  const got = await Promise.allSettled(keys.map((key) => loadCell(key)));
  state.loadError = got.some((r) => r.status === 'rejected');
  if (list.center !== c) return; // moved on while loading
  got.forEach((r, i) => { if (r.status === 'fulfilled') list = markLoaded(list, keys[i]); });
  list = setNow(list, budapestLocal(new Date()));
  lastBuild = Date.now();
  const all = listOf({ ...list, active: [], order: 'nearest' }, world());
  state.counts = Object.fromEntries(CATEGORIES.map((k) => [k, 0])) as Record<Category, number>;
  for (const r of all) state.counts[r.place.cat]++;
  state.baseRows = listOf(list, world());
  state.rows = withFeatures(state.baseRows);
  renderResults();
  drawMap();
  if (state.selected) renderDetail();
}

function setCenter(c: LatLon, opts: { force?: boolean } = {}) {
  const next = moveTo(list, c, world(), opts.force); // a fix under 15 m from the center comes back unchanged
  if (next === list) return;
  list = next;
  if (opts.force) state.shown = PAGE; // a jump starts the list from the top; walking keeps what you opened
  scheduleBuild(opts.force);
}

function hoursText(h: HoursStatus | null): { text: string; cls: string } | null {
  if (!h) return null;
  const s = t();
  if (h.state === 'open') return { text: h.allDay ? s.openAllDay : h.until != null ? `${s.open} · ${s.until(formatMinutes(h.until))}` : s.open, cls: 'open' };
  if (h.state === 'closed') return { text: h.opensAt != null ? `${s.closed} · ${s.opens(formatMinutes(h.opensAt))}` : s.closed, cls: 'closed' };
  return { text: s.unclear, cls: 'unclear' };
}

function distanceHtml(m: number): string {
  const r = roundDistance(m);
  return r === 0 ? `<b class="word">${t().here}</b>` : `<b>${r}</b><small>m</small>`;
}

/** Set by a tap on a filter or the order switch, so the list that follows settles in visibly; a walk updates it quietly. */
let userChange = false;

/** Restart a one-shot CSS animation on an element. */
function replay(el: HTMLElement, cls: string) {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

// ---------- optional features (src/features) ----------

const featureCtx: FeatureCtx = {
  ui: () => state.ui,
  active: () => state.active,
  refresh: () => {
    state.rows = withFeatures(state.baseRows);
    state.shown = PAGE;
    renderResults();
    drawMap();
    if (state.selected) renderDetail();
  },
  esc: (x: string) => esc(x),
};

function withFeatures(rows: Row[]): Row[] {
  return FEATURES.reduce((r, f) => (f.filter ? f.filter(r, featureCtx) : r), rows);
}

function renderTools() {
  const tools = $('#tools');
  const html = FEATURES.filter((f) => f.slot !== 'chips').map((f) => f.tools?.(featureCtx) ?? '').join('');
  const scrolled = tools.scrollLeft;
  tools.innerHTML = html;
  tools.hidden = !html || state.outside;
  keepInView(tools, scrolled);
}

/** A chip row redrawn keeps where it was scrolled to, and scrolls just enough to show its first active chip. */
function keepInView(row: HTMLElement, scrolled: number) {
  row.scrollLeft = scrolled;
  const on = row.querySelector<HTMLElement>('.chip.on:not([data-cat=""])');
  if (on) {
    // Chips snap to their start edge, so a chip is never half under the pinned Open now. An active chip that is not
    // wholly in view is brought to the start of the row.
    const left = chipStart(row, on), right = left + on.offsetWidth;
    if (left < row.scrollLeft || right > row.scrollLeft + row.clientWidth) row.scrollLeft = left;
  }
  markEdges(row);
}

/** The scroll position that puts a chip at the start of its row, just inside the row's padding. */
function chipStart(row: HTMLElement, chip: HTMLElement): number {
  return chip.offsetLeft - row.offsetLeft - parseFloat(getComputedStyle(row).paddingLeft);
}

/** Fade the edge of a chip row that has more chips past it. */
function markEdges(row: HTMLElement) {
  const max = row.scrollWidth - row.clientWidth;
  row.classList.toggle('more-left', row.scrollLeft > 2);
  row.classList.toggle('more-right', row.scrollLeft < max - 2);
}

for (const row of [$('#chips'), $('#tools')]) {
  row.addEventListener('scroll', () => markEdges(row), { passive: true });
  // A mouse wheel scrolls a chip row sideways, so a desktop user can reach every chip without a trackpad.
  row.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX) || row.scrollWidth <= row.clientWidth) return;
    e.preventDefault();
    // One notch, one chip: step to the start of the next or the previous chip, which is where the row snaps anyway.
    const starts = [...row.querySelectorAll<HTMLElement>('.chip')].map((c) => Math.round(chipStart(row, c)));
    const at = Math.round(row.scrollLeft);
    const to = e.deltaY > 0 ? starts.find((x) => x > at + 1) : starts.reverse().find((x) => x < at - 1);
    if (to !== undefined) row.scrollTo({ left: to, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }, { passive: false });
}
new ResizeObserver(() => { markEdges($('#chips')); markEdges($('#tools')); }).observe($('#chips'));

function rowHtml(row: Row): string {
  const p = row.place;
  const label = kindLabel(p.kind, p.cat, state.ui);
  const { title, subtitle } = displayName(p, state.ui, label);
  const h = hoursText(row.hours);
  const links = wikiLinks(p.wiki, phoneLang);
  const sel = p.id === state.selected ? ' selected' : '';
  return `<li class="row${sel}" data-id="${esc(p.id)}" style="--cat:${CATEGORY_COLOR[p.cat]}">
    <button type="button" class="row-main">
      <span class="disc">${categoryIcon(p.cat)}</span>
      <span class="txt"><span class="name">${esc(title)}</span>${subtitle ? `<span class="alt">${esc(subtitle)}</span>` : ''}
        <span class="meta">${p.name ? `<span class="kind">${esc(label)}</span>` : ''}${h ? `<span class="hours ${h.cls}">${esc(h.text)}</span>` : ''}${links.length ? `<span class="wiki" title="${esc(t().wikipedia)}"><span class="w">W</span>${links.map((l) => esc(l.lang.toUpperCase())).join(' · ')}</span>` : ''}</span></span>
      <span class="dist">${distanceHtml(row.distance)}</span>
    </button>
  </li>`;
}

function renderResults() {
  const s = t();
  const list = $('#list');
  const notice = $('#notice');
  enterResults();
  const count = $('#count');
  const before = count.textContent;
  count.textContent = String(state.rows.length);
  count.dataset.unit = s.unit(state.rows.length);
  if (before && before !== count.textContent) replay(count, 'tick');
  $('#count-label').textContent = s.caption(state.rows.length, state.mode === 'gps');
  if (state.outside) {
    notice.hidden = false;
    notice.innerHTML = `${esc(s.outside)} <button type="button" class="pill" id="btn-deak">${esc(s.outsideAction)}</button>`;
    $('#btn-deak').onclick = () => goManual(DEAK_TER, 15);
  } else if (state.loadError) {
    notice.hidden = false;
    notice.innerHTML = `${esc(s.loadError)} <button type="button" class="pill" id="btn-retry">${esc(s.retry)}</button>`;
    $('#btn-retry').onclick = () => scheduleBuild(true);
  } else if (!state.rows.length) {
    notice.hidden = false;
    notice.textContent = s.empty;
  } else notice.hidden = true;
  list.innerHTML = state.rows.slice(0, state.shown).map(rowHtml).join('');
  if (userChange) { replay(list, 'settle'); userChange = false; }
  $('#more').innerHTML = state.rows.length > state.shown ? `<button type="button" class="pill" id="btn-more">+ ${state.rows.length - state.shown}</button>` : '';
  renderChips();
  renderTools();
  renderOrder();
  renderAge();
}

function renderChips() {
  const s = t();
  const chips = $('#chips');
  const all = `<button type="button" class="chip${state.active.size ? '' : ' on'}" data-cat="" aria-pressed="${!state.active.size}">${esc(s.all)}</button>`;
  const lead = FEATURES.filter((f) => f.slot === 'chips').map((f) => f.tools?.(featureCtx) ?? '').join('');
  const leadBox = $('#lead-tools');
  leadBox.innerHTML = lead;
  leadBox.hidden = !lead;
  const scrolled = chips.scrollLeft;
  chips.innerHTML = all + CATEGORIES.map((c) => {
    const on = state.active.has(c);
    const n = state.counts[c] ?? 0;
    return `<button type="button" class="chip${on ? ' on' : ''}${n ? '' : ' zero'}" data-cat="${c}" aria-pressed="${on}" style="--cat:${CATEGORY_COLOR[c]}">${categoryIcon(c, 16)}<span>${esc(s.categories[c])}</span><em>${n}</em></button>`;
  }).join('');
  keepInView(chips, scrolled);
}

function renderOrder() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('.order button')) {
    const o = b.dataset.order as Order;
    b.textContent = o === 'nearest' ? t().nearest : t().relevant;
    b.setAttribute('aria-checked', String(state.order === o));
    b.classList.toggle('on', state.order === o);
  }
}

function dataAgeDays(meta: Meta): number {
  return Math.max(0, Math.floor((Date.now() - Date.parse(meta.osmDate)) / 86400_000));
}

function renderAge() {
  const meta = state.meta;
  if (!meta) return;
  const days = dataAgeDays(meta);
  const date = new Intl.DateTimeFormat(state.ui === 'hu' ? 'hu-HU' : 'en-GB', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'Europe/Budapest' }).format(new Date(meta.osmDate));
  const age = $('#age');
  const stale = days > STALE_DAYS;
  age.textContent = t().dataAge(date, days) + (stale ? ` — ${t().dataStale}` : '');
  age.classList.toggle('stale', stale);
  // Old data is said above the list too, where it is seen, not only in the footer under every row.
  const top = $('#stale');
  top.hidden = !stale;
  top.textContent = stale ? `${t().dataStale} ${t().dataAge(date, days)}` : '';
}

// ---------- detail ----------

function select(id: string | null, fromMap = false) {
  state.selected = id;
  for (const li of document.querySelectorAll<HTMLElement>('.list .row')) li.classList.toggle('selected', li.dataset.id === id);
  drawMap();
  renderDetail();
  if (id && fromMap) {
    const idx = state.rows.findIndex((r) => r.place.id === id);
    if (idx >= state.shown) { state.shown = idx + 1; renderResults(); }
    document.querySelector(`.list .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}

function renderDetail() {
  const sheet = $('#detail');
  const row = state.rows.find((r) => r.place.id === state.selected);
  if (!row) { sheet.hidden = true; app.classList.remove('has-detail'); return; }
  const p = row.place;
  const s = t();
  const label = kindLabel(p.kind, p.cat, state.ui);
  const { title, subtitle } = displayName(p, state.ui, label);
  const h = hoursText(row.hours);
  const links = wikiLinks(p.wiki, phoneLang);
  const same = sheet.dataset.id === p.id && !sheet.hidden;
  const rawOpen = same && !!sheet.querySelector<HTMLDetailsElement>('details.raw')?.open;
  const scrolled = same ? sheet.querySelector('.sheet-body')?.scrollTop ?? 0 : 0;
  sheet.hidden = false;
  sheet.dataset.id = p.id;
  app.classList.add('has-detail');
  sheet.style.setProperty('--cat', CATEGORY_COLOR[p.cat]);
  sheet.innerHTML = `
    <div class="sheet-head">
      <span class="disc big">${categoryIcon(p.cat, 28)}</span>
      <div class="txt"><h2>${esc(title)}</h2>${subtitle ? `<p class="alt">${esc(subtitle)}</p>` : ''}<p class="kind">${esc(label)}${p.addr ? ` · ${esc(p.addr)}` : ''}</p></div>
      <button class="round" id="btn-detail-close" type="button">${ICON.close}<span class="sr">${esc(s.close)}</span></button>
    </div>
    <div class="sheet-body">
      <div class="facts"><p class="dist-line">${distanceHtml(row.distance)}</p>${h ? `<p class="hours ${h.cls}">${esc(h.text)}</p>` : ''}</div>
      ${p.hours ? `<details class="raw"><summary>${esc(s.hoursRaw)}</summary><code>${esc(p.hours)}</code><p>${esc(s.hoursNote)}</p></details>` : ''}
      ${FEATURES.map((f) => f.detail?.(p, featureCtx) ?? '').join('')}
      ${links.length ? `<div class="wiki-links">${links.map((l) => `<a class="wiki-link" href="${esc(l.url)}" target="_blank" rel="noopener" lang="${esc(l.lang)}" title="${esc(l.title)}"><span class="code">${esc(l.lang.toUpperCase())}</span><span class="t">${esc(l.title)}</span>${ICON.arrow}</a>`).join('')}</div>` : ''}
    </div>`;
  $('#btn-detail-close').onclick = () => select(null);
  const raw = sheet.querySelector<HTMLDetailsElement>('details.raw');
  // A rebuild while walking (or the minute tick) redraws the sheet: what the user opened stays open, where it was.
  if (raw && rawOpen) { raw.open = true; raw.dataset.restored = '1'; }
  sheet.querySelector('.sheet-body')!.scrollTop = scrolled;
  // Opening the raw hours scrolls the sheet's body so all of it shows; the title row above it never moves.
  raw?.addEventListener('toggle', () => {
    if (raw.dataset.restored) { delete raw.dataset.restored; return; }
    if (raw.open) raw.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  });
}

// ---------- location ----------

let watchId: number | null = null;

function startGps() {
  if (!('geolocation' in navigator)) { gpsFailed('unavailable'); return; }
  state.gps = 'locating';
  renderMapNote();
  watchId = navigator.geolocation.watchPosition(onFix, (err) => gpsFailed(err.code === err.PERMISSION_DENIED ? 'denied' : 'unavailable'), {
    enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000,
  });
}

let firstFix = true;
/** True while the page shows Deák tér (or the last spot) because location failed, not because the user chose a spot. */
let fellBack = false;
function onFix(pos: GeolocationPosition) {
  const fix = { lat: pos.coords.latitude, lon: pos.coords.longitude };
  state.gps = 'ok';
  state.lastFix = fix;
  if (state.mode === 'manual' && fellBack) {
    // A slow first fix (indoors, a cold start) after the timeout: follow the phone now, as if it had come in time.
    fellBack = false;
    state.mode = 'gps';
    app.classList.remove('manual');
    firstFix = false;
    map.fitBounds(L.latLng(fix.lat, fix.lon).toBounds(RADIUS_M * 2.1), { animate: false });
    setCenter(fix, { force: true });
  } else if (state.mode !== 'manual') {
    state.mode = 'gps';
    enterResults();
    if (firstFix) { map.fitBounds(L.latLng(fix.lat, fix.lon).toBounds(RADIUS_M * 2.1), { animate: false }); firstFix = false; }
    else if (!map.getBounds().pad(-0.2).contains([fix.lat, fix.lon])) map.panTo([fix.lat, fix.lon]);
    setCenter(fix);
  }
  drawMap();
  renderMapNote();
}

function gpsFailed(status: GpsStatus) {
  state.gps = status;
  if (watchId != null && status === 'denied') { navigator.geolocation.clearWatch(watchId); watchId = null; }
  if (state.mode !== 'gps') goManual(state.center ?? DEAK_TER, state.center ? map.getZoom() : 15, true);
  renderMapNote();
}

/** Pick-a-spot mode at `c`. `auto` when location failed and the page chose the spot, so a late fix may still take over. */
function goManual(c: LatLon, zoom?: number, auto = false) {
  fellBack = auto && state.gps !== 'denied';
  state.mode = 'manual';
  enterResults();
  app.classList.add('manual');
  map.setView([c.lat, c.lon], zoom ?? map.getZoom(), { animate: false });
  setCenter(c, { force: true });
  renderMapNote();
}

function backToMe() {
  if (!state.lastFix) { startGps(); return; }
  fellBack = false;
  state.mode = 'gps';
  app.classList.remove('manual');
  map.fitBounds(L.latLng(state.lastFix.lat, state.lastFix.lon).toBounds(RADIUS_M * 2.1));
  setCenter(state.lastFix, { force: true });
  renderMapNote();
}

function renderMapNote() {
  const note = $('.map-note');
  const s = t();
  let text = '';
  if (state.gps === 'locating' && state.mode !== 'manual') text = s.locating;
  else if (state.mode === 'manual') text = state.gps === 'denied' ? s.denied : state.gps === 'unavailable' ? s.unavailable : s.manual;
  note.hidden = !text;
  note.querySelector('p')!.textContent = text;
  const me = $('#btn-me');
  me.hidden = !(state.mode === 'manual' && state.gps !== 'denied' && 'geolocation' in navigator);
  me.querySelector('span')!.textContent = s.backToMe;
}

// Dragging the map, or tapping it, means "look around there".
map.on('dragstart', () => {
  fellBack = false; // the user is choosing where to look
  if (state.mode === 'gps') { state.mode = 'manual'; app.classList.add('manual'); renderMapNote(); }
});
map.on('zoomend', () => drawMap());
map.on('moveend', () => {
  if (state.mode !== 'manual') return;
  const c = map.getCenter();
  setCenter({ lat: c.lat, lon: c.lng });
});
map.on('click', (e: L.LeafletMouseEvent) => {
  if (state.mode === 'none') return;
  // Following the phone's own position, a stray tap must not throw it away: it only closes the open sheet.
  // Dragging the map is the deliberate way to look somewhere else, and in pick-a-spot mode a tap moves the spot.
  if (state.mode === 'gps') { if (state.selected) select(null); return; }
  fellBack = false;
  map.panTo(e.latlng);
  renderMapNote();
});

// ---------- search ----------

let searchRows: SearchRow[] | null = null;
let searchFolded: string[] = [];
let searchNames: string[] = [];

async function openSearch() {
  const s = t();
  $('#search').hidden = false;
  const q = $<HTMLInputElement>('#q');
  q.placeholder = s.searchPlaceholder;
  q.focus();
  // The name index is the one big download (about 0.6 MB): say its size before it starts, so mobile data is not a surprise.
  const gz = state.meta?.searchGz;
  const size = gz ? ` (${new Intl.NumberFormat(state.ui === 'hu' ? 'hu-HU' : 'en-GB', { maximumFractionDigits: 1 }).format(gz / 1e6)} MB)` : '';
  $('#search-hint').textContent = searchRows ? s.searchHint : `${s.loadingNames}${size}`;
  if (!searchRows) {
    try {
      const res = await fetch(dataUrl('search.json'));
      searchRows = (await res.json()) as SearchRow[];
      searchFolded = searchRows.map((r) => fold(`${r[0]} ${r[1]}`));
      searchNames = searchRows.map((r) => fold(r[0]));
      $('#search-hint').textContent = s.searchHint;
    } catch {
      $('#search-hint').textContent = s.loadError;
      return;
    }
  }
  runSearch();
}

function runSearch() {
  const s = t();
  const out = $('#search-results');
  const raw = $<HTMLInputElement>('#q').value;
  const words = fold(raw).split(' ').filter(Boolean);
  if (!searchRows || !words.length) { out.innerHTML = ''; return; }
  // Best match first: the whole name, then a name with a word that starts with the first word typed, then any match.
  // Among equal matches, the lowest cost wins: the distance, plus 250 m for each word of the name beyond those typed,
  // divided by the category weight of "most relevant". So "bazilika" at Deák tér finds the basilica 320 m away before its
  // treasury (300 m, two more words), a souvenir shop named Bazilika, and another basilica 10 km away.
  const ref = state.center ?? DEAK_TER;
  const hits: { i: number; rank: number; cost: number }[] = [];
  // Every match is ranked (about 28,000 names, a few milliseconds), so a short word still finds the nearest place.
  for (let i = 0; i < searchRows.length; i++) {
    const f = searchFolded[i];
    if (!words.every((w) => f.includes(w))) continue;
    const name = searchNames[i];
    const rank = name === words.join(' ') ? 0 : f.split(' ').some((x) => x.startsWith(words[0])) ? 1 : 2;
    const extra = Math.max(0, name.split(' ').length - words.length);
    const d = distanceM(ref, { lat: searchRows[i][3], lon: searchRows[i][4] });
    hits.push({ i, rank, cost: (d + 250 * extra) / CATEGORY_WEIGHT[searchRows[i][2]] });
  }
  hits.sort((a, b) => a.rank - b.rank || a.cost - b.cost);
  out.innerHTML = hits.length
    ? hits.slice(0, 30).map(({ i }) => {
      const [name, alt, cat, lat, lon, id] = searchRows![i];
      const d = distanceM(ref, { lat, lon });
      return `<li class="row" style="--cat:${CATEGORY_COLOR[cat]}"><button type="button" class="row-main" data-id="${esc(id)}" data-lat="${lat}" data-lon="${lon}">
        <span class="disc">${categoryIcon(cat)}</span><span class="txt"><span class="name">${esc(name)}</span>${alt ? `<span class="alt">${esc(alt)}</span>` : ''}<span class="meta"><span class="kind">${esc(s.categories[cat])}</span></span></span>
        <span class="dist">${d < 1000 ? `<b>${roundDistance(d)}</b><small>m</small>` : `<b>${(d / 1000).toFixed(1)}</b><small>km</small>`}</span></button></li>`;
    }).join('')
    : `<li class="none">${esc(s.searchEmpty)}</li>`;
}

function closeSearch() { $('#search').hidden = true; }

// ---------- about ----------

function openAbout() {
  const s = t();
  const meta = state.meta;
  const fmt = (iso: string) => new Intl.DateTimeFormat(state.ui === 'hu' ? 'hu-HU' : 'en-GB', { dateStyle: 'long', timeZone: 'Europe/Budapest' }).format(new Date(iso));
  $('#about-inner').innerHTML = `
    <div class="about-head">${TOWER}<h2>${esc(s.aboutTitle)}</h2><button class="round" id="btn-about-close" type="button">${ICON.close}<span class="sr">${esc(s.close)}</span></button></div>
    <p>${esc(s.aboutBody)}</p>
    <h3>${esc(s.privacyTitle)}</h3>
    <ul class="privacy">${[...s.privacy, ...FEATURES.flatMap((f) => (f.privacy ? [f.privacy(state.ui)] : []))].map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <h3>${esc(s.language)}</h3>
    <div class="order lang-choice" role="radiogroup">
      <button type="button" role="radio" data-lang="hu" class="${state.ui === 'hu' ? 'on' : ''}" aria-checked="${state.ui === 'hu'}">Magyar</button>
      <button type="button" role="radio" data-lang="en" class="${state.ui === 'en' ? 'on' : ''}" aria-checked="${state.ui === 'en'}">English</button>
    </div>
    <h3>${esc(s.sourcesTitle)}</h3>
    <p>${esc(s.sources)}</p>
    <p><a href="https://www.openstreetmap.org/fixthemap" target="_blank" rel="noopener">${esc(s.fixMap)}</a></p>
    ${meta ? `<p class="small">OpenStreetMap: ${esc(fmt(meta.osmDate))} · Wikipedia: ${esc(fmt(meta.wikiDate))} · ${meta.counts.total} / ${meta.counts.articles} W</p>` : ''}
    ${meta && dataAgeDays(meta) > STALE_DAYS ? `<p class="notice stale">${esc(s.dataStale)}</p>` : ''}
    <p class="small"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap ODbL</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">CC BY-SA 4.0</a> · ${esc(s.licence)}</p>`;
  $('#about').hidden = false;
  $('#btn-about-close').onclick = () => { $('#about').hidden = true; };
  for (const b of document.querySelectorAll<HTMLButtonElement>('.lang-choice button')) b.onclick = () => { setLang(b.dataset.lang as UiLang); openAbout(); };
}

// ---------- language ----------

function setLang(ui: UiLang) {
  state.ui = ui;
  try { localStorage.setItem(LANG_KEY, ui); } catch { /* private mode: the choice lasts this visit */ }
  renderStatic();
  if (state.center) renderResults();
  renderDetail();
  renderMapNote();
}

function renderStatic() {
  const s = t();
  document.documentElement.lang = state.ui;
  document.title = `Kilátó · ${s.tagline}`;
  $('#btn-lang').textContent = state.ui === 'hu' ? 'EN' : 'HU';
  $('#btn-lang').setAttribute('aria-label', `${s.language}: ${state.ui === 'hu' ? 'English' : 'Magyar'}`);
  $('#btn-search .sr').textContent = s.search;
  $('#btn-about .sr').textContent = s.about;
  $('#btn-search-close .sr').textContent = s.close;
  $('#btn-about2').textContent = s.about;
  $('#intro h1').textContent = dataMismatch ? s.newVersionTitle : metaFailed ? s.loadErrorTitle : s.askTitle;
  $('#intro .lead').textContent = dataMismatch ? s.newVersion : metaFailed ? s.loadError : s.askBody;
  $('#btn-start').textContent = dataMismatch ? s.reload : metaFailed ? s.retry : s.askButton;
  $('#btn-skip').textContent = s.askSkip;
  $('#btn-skip').hidden = metaFailed;
  $('#intro').classList.toggle('failed', metaFailed);
}

// ---------- events ----------

$('#btn-start').onclick = () => {
  if (dataMismatch) { location.reload(); return; }
  if (metaFailed) { start(); return; }
  $('#intro').classList.add('busy');
  startGps();
};
$('#btn-skip').onclick = () => goManual(DEAK_TER, 15);
$('#btn-me').onclick = backToMe;
$('#btn-lang').onclick = () => setLang(state.ui === 'hu' ? 'en' : 'hu');
$('#btn-about').onclick = openAbout;
$('#btn-about2').onclick = openAbout;
$('#btn-search').onclick = openSearch;
$('#btn-search-close').onclick = closeSearch;
$('#q').addEventListener('input', runSearch);
$('#search-results').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
  if (!b) return;
  closeSearch();
  // The place asked for must show, so the filters step aside: every category, every kind, open or not.
  list = toggleCategory(list, null);
  for (const f of FEATURES) f.reset?.();
  goManual({ lat: Number(b.dataset.lat), lon: Number(b.dataset.lon) }, 16);
  state.selected = b.dataset.id!;
});
$('#chips').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-cat]');
  if (!b) return;
  const c = b.dataset.cat as Category | '';
  list = toggleCategory(list, c || null);
  state.shown = PAGE;
  userChange = true;
  scheduleBuild(true);
});
$('#lead-tools').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-feature]');
  if (!b) return;
  userChange = true;
  FEATURES.find((f) => f.id === b.dataset.feature)?.onTool?.(b, featureCtx);
});
$('#tools').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-feature]');
  if (!b) return;
  userChange = true;
  FEATURES.find((f) => f.id === b.dataset.feature)?.onTool?.(b, featureCtx);
});
$('.order').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-order]');
  if (!b) return;
  list = setOrder(list, b.dataset.order as Order);
  state.shown = PAGE;
  userChange = true;
  scheduleBuild(true);
});
$('#list').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>('.row');
  if (!li) return;
  const id = li.dataset.id!;
  select(state.selected === id ? null : id);
  const p = state.rows.find((r) => r.place.id === id)?.place;
  if (p && state.selected) map.panInside([p.lat, p.lon], { padding: [40, 40] });
});
$('#more').addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('#btn-more')) return;
  state.shown += PAGE * 2;
  renderResults();
  drawMap();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeSearch(); $('#about').hidden = true; select(null); } });

// Open now changes with the clock: rebuild every minute, and when the page comes back into view.
setInterval(() => { if (state.center) scheduleBuild(true); }, 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.center) scheduleBuild(true); });

// ---------- start ----------

/** The place data could not be reached at start: the first screen says so and its button tries again. */
let metaFailed = false;
/** The data files are of another version than this copy of the page: the button reloads the page. */
let dataMismatch = false;

function start() {
  if (metaFailed) $('#intro').classList.add('busy');
  loadMeta()
    .then(async () => {
      metaFailed = false;
      $('#intro').classList.remove('busy');
      renderStatic();
      renderAge();
      // A tap on the first screen may have come before this file: build the list for it now.
      if (list.center) scheduleBuild(true);
      // A phone that already allowed location skips the question.
      try {
        const perm = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
        if (perm?.state === 'granted') { $('#intro').classList.add('busy'); startGps(); }
      } catch { /* the Permissions API is optional */ }
    })
    .catch(() => {
      metaFailed = true;
      $('#intro').classList.remove('busy');
      renderStatic();
    });
}

renderStatic();
start();

// A read-only view of what the list and the map show, for the end-to-end tests. It sends nothing and changes nothing.
Object.defineProperty(window, 'kilato', {
  value: Object.freeze({
    rows: () => state.rows.map((r) => ({ id: r.place.id, lat: r.place.lat, lon: r.place.lon, cat: r.place.cat, kind: r.place.kind, open: r.hours?.state ?? null, wiki: !!r.place.wiki, distance: r.distance })),
    center: () => (state.center ? { ...state.center } : null),
    markers: () => [...markers.keys()],
    /** Where a place's marker is drawn, in pixels from the map's top left corner, so a test can tap it. */
    point: (id: string) => { const m = markers.get(id); if (!m) return null; const pt = map.latLngToContainerPoint(m.getLatLng()); return { x: pt.x, y: pt.y }; },
    mode: () => state.mode,
  }),
});
