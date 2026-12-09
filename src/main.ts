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
import { byNearest, byRelevant, CATEGORY_WEIGHT, hasWiki, type Order, type Place, type Row } from './core/nearby.ts';
import { displayName, fold, phoneLanguage, searchCost, uiLanguage, wikiLinks, type UiLang } from './core/text.ts';
import { kindLabel, STRINGS } from './i18n.ts';
import { CATEGORY_COLOR, categoryIcon, CHIP_ON, ICON, SCENE, TOWER } from './icons.ts';

// ---------- state ----------

const DEAK_TER: LatLon = { lat: 47.4979, lon: 19.054 };
const MIN_UPDATE_MS = 2000; // the list is rebuilt at most this often while walking
const FEATURED_ON_MAP = 40; // full markers on a crowded map: the first rows of the list
const PAGE = 60; // rows rendered per batch
const STALE_DAYS = 10;
const LANG_KEY = 'kilato.lang';

/** lost: following the phone, a fix came and then an error (a metro, a tunnel, location turned off at the system level). */
type GpsStatus = 'idle' | 'locating' | 'ok' | 'denied' | 'unavailable' | 'lost';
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
      <button class="langpill" id="btn-lang" type="button"><span data-l="hu">HU</span><span data-l="en">EN</span></button>
      <button class="round" id="btn-about" type="button">${ICON.info}<span class="sr"></span></button>
    </div>
  </header>
  <section class="mapwrap">
    <div id="map"></div>
    <div class="crosshair" aria-hidden="true"></div>
    <div class="map-note" hidden><p></p><button type="button" class="pill" id="btn-look"></button><button type="button" class="pill" id="btn-me">${ICON.locate}<span></span></button></div>
  </section>
  <section class="panel">
    <div class="stripe" aria-hidden="true"><i></i><i></i><i></i></div>
    <div class="intro" id="intro">
      <div class="scene-wrap">${SCENE}</div>
      <h1></h1>
      <p class="lead"></p>
      <button class="cta" id="btn-start" type="button"></button>
      <button class="link" id="btn-skip" type="button"></button>
    </div>
    <div class="results loading" id="results" hidden>
      <h1 class="sr" id="results-title"></h1>
      <p class="sr" id="status" aria-live="polite"></p>
      <p class="loading-text" id="loading-text"></p>
      <div class="summary">
        <b class="count" id="count"></b>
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
      <div id="feature-notes"></div>
      <section class="nownear" id="nownear" hidden><h2 class="nownear-title"></h2><div class="nownear-cards"></div></section>
      <ol class="list" id="list">${'<li class="row skel" aria-hidden="true"><span></span><span></span></li>'.repeat(3)}</ol>
      <div class="more" id="more"></div>
      <footer class="foot">
        <p id="age"></p>
        <p class="credits">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://www.wikipedia.org/" target="_blank" rel="noopener">Wikipedia</a> · <button type="button" class="link" id="btn-about2"></button></p>
      </footer>
    </div>
  </section>
  <aside class="sheet" id="detail" role="dialog" aria-labelledby="detail-title" hidden></aside>
  <aside class="overlay" id="search" role="dialog" aria-modal="true" hidden>
    <div class="overlay-inner">
      <div class="search-head">
        <input id="q" type="search" autocomplete="off" enterkeyhint="go">
        <button class="round" id="btn-search-close" type="button">${ICON.close}<span class="sr"></span></button>
      </div>
      <p class="hint" id="search-hint"></p>
      <ol class="list results-list" id="search-results"></ol>
      <p class="hint" id="search-more" hidden></p>
    </div>
  </aside>
  <aside class="overlay" id="about" role="dialog" aria-modal="true" hidden><div class="overlay-inner about" id="about-inner"></div></aside>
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
  /**
   * A tap opens the marker whose centre is nearest to it. Leaflet's own test takes the last one drawn within reach
   * (radius plus tolerance, about 12 px), so in a dense street a tap on one marker's centre opened its neighbour.
   * Equally near: the one on top.
   */
  _onClick(this: any, e: MouseEvent) {
    const point = this._map.mouseEventToLayerPoint(e);
    let hit: any = null;
    let best = Infinity;
    for (let order = this._drawFirst; order; order = order.next) {
      const layer = order.layer;
      if (!layer.options.interactive || !layer._containsPoint(point)) continue;
      if ((e.type === 'click' || e.type === 'preclick') && this._map._draggableMoved(layer)) continue;
      const d = point.distanceTo(layer._point);
      if (d <= best) { best = d; hit = layer; }
    }
    this._fireEvent(hit ? [hit] : false, e);
  },
});
// Two canvases in panes of their own: the small dots at the back, which take no taps (they cover the circle, so a tap
// anywhere would open some place nobody aimed at), and the full markers above them, which do.
map.createPane('dots').style.zIndex = '410';
map.createPane('pins').style.zIndex = '420';
const dots = new (SharpCanvas as any)({ padding: 0, pane: 'dots' }) as L.Canvas;
const pins = new (SharpCanvas as any)({ padding: 0, tolerance: 6, pane: 'pins' }) as L.Canvas;
const markerLayer = L.layerGroup().addTo(map);
const markers = new Map<string, { m: L.CircleMarker; big: boolean; look: string }>();
/** The ids of the full markers in drawing order, last time: unchanged, the markers need no reordering. */
let lastFront = '';
let ring: L.Circle | null = null;
let meMarker: L.Marker | null = null;

// The map's box changes size between the start screen and the results, and on rotation: tell Leaflet every time.
new ResizeObserver(() => map.invalidateSize({ pan: false })).observe(document.querySelector('.mapwrap')!);
map.on('resize', () => { if (fitPending) fitToList(); });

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
    const big = sel || i < featured;
    let e = markers.get(p.id);
    if (e && e.big !== big) { markerLayer.removeLayer(e.m); e = undefined; } // a dot that became a marker, or back
    if (!e) {
      // bubblingMouseEvents off: a tap on a place opens it and never reaches the map, which would close it again
      // (following the phone) or move the spot onto the tap (pick-a-spot).
      const m = big
        ? L.circleMarker([p.lat, p.lon], { renderer: pins, radius: 5, weight: 1.5, color: TOKEN.panel, fillColor: CATEGORY_COLOR[p.cat], fillOpacity: 1, bubblingMouseEvents: false })
        : L.circleMarker([p.lat, p.lon], { renderer: dots, interactive: false, radius: dotR, weight: 0, fillColor: CATEGORY_COLOR[p.cat], fillOpacity: 0.6 });
      if (big) m.on('click', () => select(p.id, true, true));
      m.addTo(markerLayer);
      e = { m, big, look: big ? '' : `dot ${dotR}` };
      markers.set(p.id, e);
    }
    // A walk step changes distances, not looks: restyle (and so redraw) only the markers whose look changed.
    const look = sel ? 'sel' : big ? `big ${hasWiki(p)}` : `dot ${dotR}`;
    if (look === e.look) return;
    e.look = look;
    if (sel) e.m.setStyle({ radius: 11, weight: 4, color: TOKEN.ink, fillOpacity: 1 });
    else if (big) e.m.setStyle({ radius: hasWiki(p) ? 6.5 : 5, weight: 1.5, color: TOKEN.panel, fillOpacity: 1 });
    else e.m.setStyle({ radius: dotR });
  });
  for (const [id, e] of markers) if (!keep.has(id)) { markerLayer.removeLayer(e.m); markers.delete(id); }
  // Drawing order among the markers: the top of the list from the last to the first, then the chosen place.
  const front = `${dense ? rows.slice(0, featured).map((r) => r.place.id).join(' ') : ''}|${state.selected ?? ''}`;
  if (front === lastFront) return;
  lastFront = front;
  if (dense) for (let i = featured - 1; i >= 0; i--) markers.get(rows[i].place.id)?.m.bringToFront();
  if (state.selected) markers.get(state.selected)?.m.bringToFront();
}

/**
 * Zoom the map to what the list shows, around the centre: the full markers (the first rows), or the whole circle when
 * they spread that far. At Deák tér the 40 nearest places lie within about 100 m, and the 1 km view piled them on your
 * own position. Called after a jump, the first fix, and a change of order or filter; never while walking.
 */
let fitPending = false;
function fitToList() {
  const c = list.center;
  if (!c || !state.rows.length) { fitPending = false; return; }
  // A map box that is still being laid out (the start screen giving way to the results) would give a zoom for a box a
  // few pixels high, far out over the county: wait for the size Leaflet reports next.
  const size = map.getSize();
  if (size.x < 120 || size.y < 120) { fitPending = true; return; }
  fitPending = false;
  const n = Math.min(state.rows.length, state.shown, FEATURED_ON_MAP);
  const near = state.rows.slice(0, n).map((row) => row.distance).sort((a, b) => a - b);
  let far = near[near.length - 1] ?? 0;
  // In Most relevant the full markers spread over the whole circle; at a busy place the 1 km view then heaps 3,000 dots
  // and 40 markers on your position. Past 400 m the map shows the nearest 15 of them instead, so streets stay readable.
  const crowded = state.rows.length > 400;
  if (crowded && far > 400) far = Math.min(400, near[Math.min(near.length, 15) - 1]);
  const r = Math.min(RADIUS_M * 1.05, Math.max(150, far * 1.15 + 20));
  const zoom = Math.min(18, map.getBoundsZoom(L.latLng(c.lat, c.lon).toBounds(2 * r), false));
  map.setView([c.lat, c.lon], zoom, { animate: false });
}

/** Show a place the user opened from the list. In pick-a-spot mode the spot is the map's centre, so it never moves: the map zooms out around it instead. */
function showOnMap(p: Place) {
  const c = list.center;
  if (state.mode === 'manual' && c) {
    if (map.getBounds().pad(-0.1).contains([p.lat, p.lon])) return;
    const dLat = Math.abs(p.lat - c.lat), dLon = Math.abs(p.lon - c.lon);
    const b = L.latLngBounds([c.lat - dLat, c.lon - dLon], [c.lat + dLat, c.lon + dLon]);
    map.setView([c.lat, c.lon], Math.min(map.getZoom(), map.getBoundsZoom(b, false, L.point(60, 60))), { animate: false });
  } else map.panInside([p.lat, p.lon], { padding: [40, 40] });
}

// ---------- data ----------

const dataUrl = (path: string) => new URL(`data/${path}`, document.baseURI).toString();

async function loadMeta() {
  const res = await fetch(dataUrl('meta.json'), { cache: 'no-cache' });
  if (!res.ok) throw new Error(`meta ${res.status}`);
  // The dev server answers a missing file with the page itself: on a fresh checkout that means no data was built yet.
  noData = import.meta.env.DEV && !(res.headers.get('content-type') ?? '').includes('json');
  if (noData) throw new Error('no data built');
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
  state.baseRows = listOf(list, world());
  // The chip counts need every category; with none switched on (the default) that is the list itself, built once.
  const all = list.active.length ? listOf({ ...list, active: [], order: 'nearest' }, world()) : state.baseRows;
  state.counts = Object.fromEntries(CATEGORIES.map((k) => [k, 0])) as Record<Category, number>;
  for (const r of all) state.counts[r.place.cat]++;
  state.rows = withFeatures(state.baseRows);
  renderResults();
  if (fitPending) fitToList();
  drawMap();
  if (state.selected) renderDetail();
  if (focusOnBuild && state.selected) { focusOnBuild = false; $('#detail-title')?.focus({ preventScroll: true }); }
}

/** A search hit opens its place once the list around it is built: focus goes to the sheet then. */
let focusOnBuild = false;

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
  if (h.state === 'closed') {
    if (h.opensAt == null) return { text: s.closed, cls: 'closed' };
    const at = formatMinutes(h.opensAt);
    const when = h.opensIn ? s.opensOn(h.opensIn, (list.now.wd + h.opensIn) % 7, at) : s.opens(at);
    return { text: `${s.closed} · ${when}`, cls: 'closed' };
  }
  // On a public holiday most hours say nothing about it: the row says why it cannot tell.
  return { text: h.reason?.startsWith('public holiday') ? s.holiday : s.unclear, cls: 'unclear' };
}

function distanceHtml(m: number): string {
  const r = roundDistance(m);
  return r === 0 ? `<b class="word">${t().here}</b>` : `<b>${r}</b><small>m</small>`;
}

/** A distance that may be over 1 km (search hits, the distance from you in pick-a-spot mode). */
function longDistanceHtml(d: number): string {
  if (d < 1000) return distanceHtml(d);
  const km = new Intl.NumberFormat(state.ui === 'hu' ? 'hu-HU' : 'en-GB', { maximumFractionDigits: 1 }).format(d / 1000);
  return `<b>${km}</b><small>km</small>`;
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
    fitToList();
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
  tools.hidden = !html || state.outside;
  if (lastHtml.get(tools) === html) return; // reading the scroll position would make the browser lay out the page now
  const scrolled = tools.scrollLeft;
  setHtml(tools, html);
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

/**
 * Set a part of the page only when its HTML changed. A walk step or the minute tick rebuilds the list's state many
 * times a minute and most parts come out the same: they keep their nodes, their scroll and the focus inside them.
 */
const lastHtml = new WeakMap<Element, string>();
function setHtml(el: Element, html: string): boolean {
  if (lastHtml.get(el) === html) return false;
  el.innerHTML = html;
  lastHtml.set(el, html);
  return true;
}

/**
 * The rows, matched to the ones on screen by place. A walk step changes distances and sometimes the order, the minute
 * tick an hours line: a row that only moved keeps its node, a row whose distance changed gets only its distance, and a
 * row is built again only when its other text changed. So a phone that walks does not rebuild a hundred rows every few
 * seconds. A list mostly of new places is set in one go.
 */
type ShownRow = { id: string; html: string; dist: string; el: Element };
let shownRows: ShownRow[] = [];
const DIST_SLOT = '<span class="dist"></span>';
const withDist = (html: string, dist: string) => html.replace(DIST_SLOT, `<span class="dist">${dist}</span>`);
function renderRows(box: HTMLElement) {
  const intact = box.children.length === shownRows.length && shownRows.every((r, i) => box.children[i] === r.el);
  const old = new Map(intact ? shownRows.map((r) => [r.id, r]) : []);
  const next = state.rows.slice(0, state.shown).map((r) => ({ id: r.place.id, html: rowHtml(r), dist: distanceHtml(r.distance) }));
  const kept = next.filter((r) => old.get(r.id)?.html === r.html).length;
  if (kept * 2 < next.length) {
    box.innerHTML = next.map((r) => withDist(r.html, r.dist)).join('');
    shownRows = next.map((r, i) => ({ ...r, el: box.children[i] }));
    return;
  }
  const tpl = document.createElement('template');
  const oldIndex = new Map(shownRows.map((r, i) => [r.el, i]));
  shownRows = next.map((r) => {
    const was = old.get(r.id);
    if (was && was.html === r.html) {
      if (was.dist !== r.dist) was.el.querySelector('.dist')!.innerHTML = r.dist;
      return { ...r, el: was.el };
    }
    tpl.innerHTML = withDist(r.html, r.dist);
    return { ...r, el: tpl.content.firstElementChild! };
  });
  const keep = new Set(shownRows.map((r) => r.el));
  for (const el of [...box.children]) if (!keep.has(el)) el.remove();
  // Rows that stay in the same order among themselves stay put; only the others move, from the end backwards.
  const stay = inOrder(shownRows.map((r) => oldIndex.get(r.el) ?? -1));
  for (let i = shownRows.length - 1; i >= 0; i--) {
    if (stay.has(i)) continue;
    const ref = shownRows[i + 1]?.el ?? null;
    if (shownRows[i].el.nextElementSibling !== ref || !shownRows[i].el.isConnected) box.insertBefore(shownRows[i].el, ref);
  }
}

/** The positions of a longest increasing run in `a` (ignoring -1): the rows that need not move. */
function inOrder(a: number[]): Set<number> {
  const tails: number[] = []; // index into a of the smallest tail of a run of each length
  const prev: number[] = new Array(a.length).fill(-1);
  for (let i = 0; i < a.length; i++) {
    if (a[i] < 0) continue;
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (a[tails[mid]] < a[i]) lo = mid + 1; else hi = mid; }
    prev[i] = lo > 0 ? tails[lo - 1] : -1;
    tails[lo] = i;
  }
  const out = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.add(i);
  return out;
}

/** A row without its distance: the distance goes into DIST_SLOT, so a walk step can change it alone. */
function rowHtml(row: Row): string {
  const p = row.place;
  const label = kindLabel(p.kind, p.cat, state.ui);
  const { title, subtitle } = displayName(p, state.ui, label);
  const h = hoursText(row.hours);
  const links = wikiLinks(p.wiki, phoneLang);
  const sel = p.id === state.selected ? ' selected' : '';
  return `<li class="row${sel}" data-id="${esc(p.id)}" style="--cat:${CATEGORY_COLOR[p.cat]}">
    <button type="button" class="row-main">
      <span class="disc">${categoryIcon(p.cat, 22, p.kind)}</span>
      <span class="txt"><span class="name"${title === p.name ? ' lang="hu"' : ''}>${esc(title)}</span>${subtitle ? `<span class="alt">${esc(subtitle)}</span>` : ''}
        <span class="meta">${p.name ? `<span class="kind">${esc(label)}</span>` : ''}${h ? `<span class="hours ${h.cls}">${esc(h.text)}</span>` : ''}${links.length ? `<span class="wiki" title="${esc(t().wikipedia)}"><span class="w">W</span>${links.map((l) => esc(l.lang.toUpperCase())).join(' · ')}</span>` : ''}</span></span>
      ${DIST_SLOT}
    </button>
  </li>`;
}

function renderResults() {
  const s = t();
  const list = $('#list');
  const notice = $('#notice');
  enterResults();
  const results = $('#results');
  const first = results.classList.contains('loading');
  results.classList.remove('loading');
  // Outside Budapest, or when nothing could be loaded, the message leads: no row of zeros above it.
  results.classList.toggle('blocked', state.outside || (state.loadError && !state.rows.length));
  const count = $('#count');
  const before = count.textContent;
  count.textContent = String(state.rows.length);
  count.dataset.unit = s.unit(state.rows.length);
  if (before && before !== count.textContent) replay(count, 'tick');
  $('#count-label').textContent = s.caption(state.rows.length, state.mode === 'gps');
  // A screen reader hears the count when the list first arrives and after a tap on a filter or the order, not on every
  // walk step or minute tick.
  if (first || userChange) $('#status').textContent = `${state.rows.length} ${s.caption(state.rows.length, state.mode === 'gps')}`;
  if (state.outside) {
    notice.hidden = false;
    notice.innerHTML = `${esc(s.outside)} <button type="button" class="pill" id="btn-deak">${esc(s.outsideAction)}</button>`;
    $('#btn-deak').onclick = () => goManual(DEAK_TER, { zoom: 15 });
  } else if (state.loadError) {
    notice.hidden = false;
    notice.innerHTML = `${esc(s.loadError)} <button type="button" class="pill" id="btn-retry">${esc(s.retry)}</button>`;
    $('#btn-retry').onclick = () => scheduleBuild(true);
  } else if (!state.rows.length) {
    notice.hidden = false;
    notice.textContent = filtered() ? s.empty : s.emptyAll;
  } else notice.hidden = true;
  renderRows(list);
  if (userChange) { replay(list, 'settle'); userChange = false; }
  const rest = state.rows.length - state.shown;
  setHtml($('#more'), rest > 0 ? `<button type="button" class="pill" id="btn-more">${esc(s.showMore(Math.min(PAGE * 2, rest), rest))}</button>` : '');
  renderNowNear();
  setHtml($('#feature-notes'), state.outside ? '' : FEATURES.map((f) => f.note?.(featureCtx) ?? '').join(''));
  renderChips();
  renderTools();
  renderOrder();
  renderAge();
}

/** A category chip, Open now or a kind is on: the list is a filtered one. */
const filtered = () => state.active.size > 0 || state.rows.length !== state.baseRows.length;

/**
 * Near here now: the moment, above the list. The nearest open place to eat or drink, the nearest open shop, and a sight
 * with a Wikipedia article that is not closed: the best "most relevant" score within 300 m (so the church beats an old
 * office building with an article 10 m nearer), else the nearest. Only on the unfiltered list, where the nearest rows
 * are often a toilet, a cash machine and a memorial.
 */
const SIGHT_CARD_M = 300;
function renderNowNear() {
  const box = $('#nownear');
  const picks: Row[] = [];
  if (!filtered() && !state.outside) {
    const nearestOf = (test: (r: Row) => boolean) => {
      let best: Row | null = null;
      for (const r of state.rows) if (r.place.name && test(r) && (!best || byNearest(r, best) < 0)) best = r;
      return best;
    };
    // A sight OSM maps as one (a church, a monument, a museum) with an article. Not a "notable place", an article with
    // no OSM place of its own: those are buildings and squares at best, and the card is the page's first offer.
    const isSight = (r: Row) => (r.place.cat === 'sights' || r.place.cat === 'culture') && r.place.kind !== 'notable' && hasWiki(r.place) && r.hours?.state !== 'closed';
    let sight: Row | null = null;
    for (const r of state.rows) if (r.place.name && isSight(r) && r.distance <= SIGHT_CARD_M && (!sight || byRelevant(r, sight) < 0)) sight = r;
    for (const pick of [
      nearestOf((r) => r.place.cat === 'food' && r.hours?.state === 'open'),
      nearestOf((r) => r.place.cat === 'shops' && r.hours?.state === 'open'),
      sight ?? nearestOf(isSight),
    ]) if (pick) picks.push(pick);
  }
  box.hidden = !picks.length;
  if (!picks.length) return;
  const s = t();
  box.querySelector('h2')!.textContent = s.nowNear;
  setHtml(box.querySelector('.nownear-cards')!, picks.map((r) => {
    const p = r.place;
    const label = kindLabel(p.kind, p.cat, state.ui);
    const { title } = displayName(p, state.ui, label);
    const h = r.hours?.state === 'open' ? (r.hours.allDay ? s.openAllDay : r.hours.until != null ? s.until(formatMinutes(r.hours.until)) : s.open) : null;
    const links = wikiLinks(p.wiki, phoneLang);
    return `<button type="button" class="nn-card" data-id="${esc(p.id)}" style="--cat:${CATEGORY_COLOR[p.cat]}">
      <span class="nn-top"><span class="disc">${categoryIcon(p.cat, 18, p.kind)}</span><span class="dist">${distanceHtml(r.distance)}</span></span>
      <span class="nn-name"${title === p.name ? ' lang="hu"' : ''}>${esc(title)}</span>
      ${h ? `<span class="hours open">${esc(h)}</span>` : links.length ? `<span class="wiki"><span class="w">W</span>${links.slice(0, 2).map((l) => esc(l.lang.toUpperCase())).join(' · ')}</span>` : ''}
    </button>`;
  }).join(''));
}

function renderChips() {
  const s = t();
  const chips = $('#chips');
  const all = `<button type="button" class="chip${state.active.size ? '' : ' on'}" data-cat="" aria-pressed="${!state.active.size}">${esc(s.all)}</button>`;
  const lead = FEATURES.filter((f) => f.slot === 'chips').map((f) => f.tools?.(featureCtx) ?? '').join('');
  const leadBox = $('#lead-tools');
  setHtml(leadBox, lead);
  leadBox.hidden = !lead;
  // A walk step changes only the counts: they change in place, so the row keeps its scroll and its focus, and the
  // browser is not made to lay out the page in the middle of the step to read where the row was scrolled to.
  const shape = `${state.ui}|${[...state.active].join()}`;
  const ems = chips.querySelectorAll<HTMLElement>('.chip[data-cat]:not([data-cat=""]) em');
  if (chips.dataset.shape === shape && ems.length === CATEGORIES.length) {
    CATEGORIES.forEach((c, i) => {
      const n = String(state.counts[c] ?? 0);
      if (ems[i].textContent !== n) ems[i].textContent = n;
      ems[i].parentElement!.classList.toggle('zero', n === '0');
    });
    lastHtml.delete(chips);
    return;
  }
  chips.dataset.shape = shape;
  const scrolled = chips.scrollLeft;
  setHtml(chips, all + CATEGORIES.map((c) => {
    const on = state.active.has(c);
    const n = state.counts[c] ?? 0;
    const onStyle = `${CHIP_ON[c]?.fill ? `;--cat-on:${CHIP_ON[c]!.fill}` : ''}${CHIP_ON[c]?.text ? `;--on-text:${CHIP_ON[c]!.text}` : ''}`;
    return `<button type="button" class="chip${on ? ' on' : ''}${n ? '' : ' zero'}" data-cat="${c}" aria-pressed="${on}" style="--cat:${CATEGORY_COLOR[c]}${onStyle}">${categoryIcon(c, 16)}<span>${esc(s.categories[c])}</span><em>${n}</em></button>`;
  }).join(''));
  keepInView(chips, scrolled);
}

function renderOrder() {
  $('#results .order').setAttribute('aria-label', t().orderLabel);
  $('#chips').setAttribute('aria-label', t().categoriesLabel);
  for (const b of document.querySelectorAll<HTMLButtonElement>('#results .order button')) {
    const o = b.dataset.order as Order;
    b.textContent = o === 'nearest' ? t().nearest : t().relevant;
    b.setAttribute('aria-checked', String(state.order === o));
    b.tabIndex = state.order === o ? 0 : -1; // a radio group is one stop for Tab; the arrow keys move inside it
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

// ---------- layers and the Back button ----------

// The sheet, search and About each add one entry to the browser history while they are open, so the phone's Back
// button closes them instead of leaving the page. Closing one with its own button takes its entry back off.
const layers: string[] = [];
let quietPops = 0; // history.back() calls of our own, whose popstate closes nothing
let fromHistory = false; // true while a layer closes because of the Back button

function layerOpened(name: string) {
  if (layers.includes(name)) return;
  layers.push(name);
  history.pushState({ kilato: layers.length }, '');
}

function layerClosed(name: string) {
  const i = layers.lastIndexOf(name);
  if (i < 0) return;
  layers.splice(i, 1);
  if (fromHistory) return;
  quietPops++;
  history.back();
}

// A reload with a place, search or About open starts on that layer's history entry, with nothing open: step back to
// the page's own entry quietly, so the first Back press leaves the page instead of doing nothing.
const staleLayers = (history.state as { kilato?: number } | null)?.kilato;
if (typeof staleLayers === 'number' && staleLayers > 0) { quietPops++; history.go(-staleLayers); }

window.addEventListener('popstate', () => {
  if (quietPops) { quietPops--; return; }
  const top = layers[layers.length - 1];
  if (!top) return;
  fromHistory = true;
  try {
    if (top === 'about') closeAbout();
    else if (top === 'search') closeSearch();
    else select(null);
  } finally { fromHistory = false; }
});

// ---------- detail ----------

/** The control that opened the sheet or an overlay, so focus can go back to it on close. */
let opener: { id?: string; el?: HTMLElement } = {};

/** Open a place (or close the sheet with null). `fromMap`: scroll the list to it. `focus`: move focus into the sheet. */
function select(id: string | null, fromMap = false, focus = false) {
  const wasOpen = !!state.selected;
  if (id && !wasOpen) opener = { el: document.activeElement as HTMLElement };
  state.selected = id;
  for (const li of document.querySelectorAll<HTMLElement>('.list .row')) li.classList.toggle('selected', li.dataset.id === id);
  drawMap();
  renderDetail();
  if (id && fromMap) {
    const idx = state.rows.findIndex((r) => r.place.id === id);
    if (idx >= state.shown) { state.shown = idx + 1; renderResults(); }
    document.querySelector(`.list .row[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  if (id && focus) $('#detail-title')?.focus({ preventScroll: true });
  if (!id && wasOpen) restoreFocus(opener);
}

/** Focus goes back where it was: the same control, or the list row of the same place when the list was redrawn. */
function restoreFocus(o: typeof opener) {
  const active = document.activeElement;
  if (active && active !== document.body && !$('#detail').contains(active)) return; // focus is already somewhere else
  let el = o.el?.isConnected ? o.el : null;
  const rowId = o.el?.closest<HTMLElement>('.row')?.dataset.id;
  if (!el && rowId) el = document.querySelector<HTMLElement>(`.list .row[data-id="${CSS.escape(rowId)}"] .row-main`);
  el?.focus({ preventScroll: true });
}

function renderDetail() {
  const sheet = $('#detail');
  const row = state.rows.find((r) => r.place.id === state.selected);
  if (!row) {
    // A filter or a walk took the place out of the list: the choice goes with it, so the sheet does not come back by
    // itself when the filter is cleared. (Every caller runs after the list is built for the current state.)
    const wasOpen = !sheet.hidden;
    state.selected = null;
    if (wasOpen) layerClosed('detail');
    sheet.hidden = true; app.classList.remove('has-detail');
    if (wasOpen) restoreFocus(opener);
    return;
  }
  if (sheet.hidden) layerOpened('detail');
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
  // After a search hit the spot is the place itself: its distance from the spot says nothing, its distance from you does.
  const fromYou = row.distance < 5 && state.mode === 'manual' ? (state.lastFix ? distanceM(state.lastFix, p) : null) : undefined;
  const distLine = fromYou === undefined ? distanceHtml(row.distance) : fromYou === null ? '' : t().fromYou(longDistanceHtml(fromYou));
  sheet.innerHTML = `
    <div class="sheet-head">
      <span class="disc big">${categoryIcon(p.cat, 28, p.kind)}</span>
      <div class="txt"><h2 id="detail-title" tabindex="-1"${title === p.name ? ' lang="hu"' : ''}>${esc(title)}</h2>${subtitle ? `<p class="alt">${esc(subtitle)}</p>` : ''}${p.name || p.addr ? `<p class="kind">${[p.name ? label : '', p.addr ?? ''].filter(Boolean).map(esc).join(' · ')}</p>` : ''}</div>
      <button class="round" id="btn-detail-close" type="button">${ICON.close}<span class="sr">${esc(s.close)}</span></button>
    </div>
    <div class="sheet-body">
      <div class="facts">${distLine ? `<p class="dist-line${fromYou ? ' from-you' : ''}">${distLine}</p>` : ''}${h ? `<p class="hours ${h.cls}">${esc(h.text)}</p>` : ''}</div>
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
/** Following the phone, the user dragged the map away to look: the list stays around them and the map stops following. */
let lookAway = false;
/** Location was refused, and the user asked for it again: a second refusal points to the browser's settings. */
let askedAgain = false;
/**
 * In pick-a-spot mode the note says what to do until the user has done it once: after the first tap or drag on the map
 * only its buttons stay, so the note no longer covers the map it asks you to tap.
 */
let spotTouched = false;
/** The phone's own estimate of how far off the last fix may be, in metres. */
let accuracy = 0;
const ROUGH_M = 100;
let accuracyRing: L.Circle | null = null;
/** When the last fix came, to say how old the list's position is once fixes stop. */
let lastFixAt = 0;
function onFix(pos: GeolocationPosition) {
  const fix = { lat: pos.coords.latitude, lon: pos.coords.longitude };
  state.gps = 'ok';
  lastFixAt = Date.now();
  state.lastFix = fix;
  askedAgain = false;
  accuracy = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : 0;
  if (state.mode === 'manual' && fellBack) {
    // A slow first fix (indoors, a cold start) after the timeout: follow the phone now, as if it had come in time.
    fellBack = false;
    state.mode = 'gps';
    app.classList.remove('manual');
    firstFix = false;
    map.fitBounds(L.latLng(fix.lat, fix.lon).toBounds(RADIUS_M * 2.1), { animate: false });
    fitPending = true;
    setCenter(fix, { force: true });
  } else if (state.mode !== 'manual') {
    state.mode = 'gps';
    enterResults();
    // The whole circle while the places load, then the map zooms to what the list shows.
    if (firstFix) { map.fitBounds(L.latLng(fix.lat, fix.lon).toBounds(RADIUS_M * 2.1), { animate: false }); firstFix = false; fitPending = true; }
    else if (!lookAway && !map.getBounds().pad(-0.2).contains([fix.lat, fix.lon])) map.panTo([fix.lat, fix.lon]);
    setCenter(fix);
  }
  drawMap();
  renderMapNote();
}

function gpsFailed(status: GpsStatus) {
  // Following the phone after a fix, an error means the list is about where you were, not where you are: the map note
  // says so and offers to ask again. Location turned off for the site stays "denied", with its own words.
  if (state.mode === 'gps' && state.lastFix && status === 'unavailable') status = 'lost';
  state.gps = status;
  if (watchId != null && status === 'denied') { navigator.geolocation.clearWatch(watchId); watchId = null; }
  // No list yet: show Deák tér. Already looking at a spot (the user picked one, or asked for location again): stay there.
  if (state.mode === 'none') goManual(DEAK_TER, { zoom: 15, auto: true });
  else if (state.mode === 'manual' && status === 'denied') fellBack = false;
  renderMapNote();
}

/**
 * Pick-a-spot mode at `c`. `auto` when location failed and the page chose the spot, so a late fix may still take over.
 * `fit`: zoom to what the list shows once it is built (a jump); off when the user chose the view themselves.
 */
function goManual(c: LatLon, o: { zoom?: number; auto?: boolean; fit?: boolean } = {}) {
  fellBack = !!o.auto && state.gps !== 'denied';
  lookAway = false;
  if (state.mode !== 'manual') spotTouched = false; // a fresh fall-back to pick-a-spot says again what to do
  state.mode = 'manual';
  enterResults();
  app.classList.add('manual');
  map.setView([c.lat, c.lon], o.zoom ?? map.getZoom(), { animate: false });
  fitPending = o.fit ?? true;
  setCenter(c, { force: true });
  renderMapNote();
}

function backToMe() {
  if (state.gps === 'denied' || state.gps === 'lost' || !state.lastFix) {
    // Ask again: a phone that allows it this time takes over from the spot, as a late first fix does.
    if (state.gps === 'denied') askedAgain = true;
    if (state.mode === 'gps') state.gps = 'locating';
    fellBack = true;
    spotTouched = false; // the answer to asking again is worth reading
    if (watchId != null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
    startGps();
    return;
  }
  fellBack = false;
  if (state.mode === 'gps') {
    // Following the phone all along, the map was only dragged away: bring it back, the list never left.
    lookAway = false;
    fitToList();
    renderMapNote();
    return;
  }
  state.mode = 'gps';
  app.classList.remove('manual');
  map.fitBounds(L.latLng(state.lastFix.lat, state.lastFix.lon).toBounds(RADIUS_M * 2.1));
  fitPending = true;
  setCenter(state.lastFix, { force: true });
  renderMapNote();
}

function renderMapNote() {
  const note = $('.map-note');
  const s = t();
  const rough = state.mode === 'gps' && state.gps === 'ok' && accuracy > ROUGH_M;
  let text = '';
  const stopped = state.mode === 'gps' && (state.gps === 'lost' || state.gps === 'denied');
  if (state.gps === 'locating' && state.mode !== 'manual') text = s.locating;
  else if (stopped) {
    const at = new Intl.DateTimeFormat(state.ui === 'hu' ? 'hu-HU' : 'en-GB', { hour: '2-digit', minute: '2-digit' }).format(lastFixAt);
    text = state.gps === 'lost' ? s.lost(at) : askedAgain ? s.deniedSettings : s.gpsOff;
  }
  else if (state.mode === 'manual' && !spotTouched) text = state.gps === 'denied' ? (askedAgain ? s.deniedSettings : s.denied) : state.gps === 'unavailable' ? s.unavailable : s.manual;
  else if (state.mode === 'gps' && lookAway) text = s.lookAway;
  else if (rough) text = s.rough(Math.round(accuracy / 50) * 50);
  const p = note.querySelector('p')!;
  p.textContent = text;
  p.hidden = !text;
  const look = $('#btn-look');
  look.hidden = !(state.mode === 'gps' && (lookAway || rough));
  look.textContent = s.lookHere;
  const me = $('#btn-me');
  const geo = 'geolocation' in navigator;
  // Refused once: offer to ask again. Refused again: only the browser's settings can undo it, and the note says so.
  const retry = (state.mode === 'manual' && state.gps === 'denied' && geo && !askedAgain) || (stopped && !(state.gps === 'denied' && askedAgain));
  me.hidden = !((state.mode === 'manual' && state.gps !== 'denied' && geo) || retry || (state.mode === 'gps' && lookAway));
  me.querySelector('span')!.textContent = retry ? s.tryLocation : s.backToMe;
  me.classList.toggle('retry', retry);
  note.hidden = !text && look.hidden && me.hidden;
  note.classList.toggle('buttons-only', !text);
  app.classList.toggle('look-away', state.mode === 'gps' && (lookAway || rough));
  // A rough fix draws how far off it may be, so the exact-looking dot is not taken at its word.
  if (rough && state.lastFix) {
    const ll: L.LatLngExpression = [state.lastFix.lat, state.lastFix.lon];
    if (!accuracyRing) accuracyRing = L.circle(ll, { radius: accuracy, interactive: false, color: TOKEN.ink, weight: 1.5, dashArray: '4 6', fillColor: TOKEN.ink, fillOpacity: 0.06 }).addTo(map);
    else accuracyRing.setLatLng(ll).setRadius(accuracy);
  } else if (accuracyRing) { accuracyRing.remove(); accuracyRing = null; }
}

// Following the phone, a drag only moves the map: the list stays around you, and "Look around here" moves it.
// In pick-a-spot mode a drag moves the spot.
map.on('dragstart', () => {
  fellBack = false; // the user is choosing where to look
  if (state.mode === 'manual' && !spotTouched) { spotTouched = true; renderMapNote(); }
  if (state.mode === 'gps' && !lookAway) { lookAway = true; renderMapNote(); }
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
  spotTouched = true;
  map.panTo(e.latlng);
  renderMapNote();
});

// ---------- search ----------

let searchRows: SearchRow[] | null = null;
let searchFolded: string[] = [];
let searchNames: string[] = [];

/** While search or About is open, everything behind it is inert: Tab stays in the dialog, a screen reader too. */
function syncInert() {
  const open = !$('#search').hidden || !$('#about').hidden;
  for (const el of document.querySelectorAll<HTMLElement>('.bar, .mapwrap, .panel, #detail')) el.inert = open;
}

let searchOpener: HTMLElement | null = null;
let searchLoading: Promise<void> | null = null;

function openSearch() {
  const s = t();
  if ($('#search').hidden) {
    searchOpener = document.activeElement as HTMLElement;
    $('#search').hidden = false;
    layerOpened('search');
    syncInert();
  }
  $('#search').setAttribute('aria-label', s.search);
  const q = $<HTMLInputElement>('#q');
  q.placeholder = s.searchPlaceholder;
  q.setAttribute('aria-label', s.search);
  q.focus();
  q.select(); // the last name typed is still there, ready to be typed over
  loadSearch();
}

/** Fetch the name index once. A failure says so with a button to try again; typing again tries again too. */
function loadSearch() {
  if (searchRows) { $('#search-hint').textContent = t().searchHint; runSearch(); return; }
  if (searchLoading) return;
  const s = t();
  // The name index is the one big download (about 0.6 MB): say its size before it starts, so mobile data is not a surprise.
  const gz = state.meta?.searchGz;
  const size = gz ? ` (${new Intl.NumberFormat(state.ui === 'hu' ? 'hu-HU' : 'en-GB', { maximumFractionDigits: 1 }).format(gz / 1e6)} MB)` : '';
  $('#search-hint').textContent = `${s.loadingNames}${size}`;
  searchLoading = fetch(dataUrl('search.json'))
    .then((res) => { if (!res.ok) throw new Error(`search ${res.status}`); return res.json() as Promise<SearchRow[]>; })
    .then((rows) => {
      searchRows = rows;
      searchFolded = rows.map((r) => fold(`${r[0]} ${r[1]}`));
      searchNames = rows.map((r) => fold(r[0]));
      $('#search-hint').textContent = t().searchHint;
      runSearch();
    })
    .catch(() => {
      $('#search-hint').innerHTML = `${esc(t().searchLoadError)} <button type="button" class="pill" id="btn-search-retry">${esc(t().retry)}</button>`;
      $('#btn-search-retry').onclick = () => { loadSearch(); $('#q').focus(); };
    })
    .finally(() => { searchLoading = null; });
}

function runSearch() {
  const s = t();
  const out = $('#search-results');
  const raw = $<HTMLInputElement>('#q').value;
  const words = fold(raw).split(' ').filter(Boolean);
  const more = $('#search-more');
  more.hidden = true;
  if (!searchRows) { out.innerHTML = ''; if (words.length) loadSearch(); return; }
  if (!words.length) { out.innerHTML = ''; return; }
  // Lowest cost first (searchCost in src/core/text.ts): distance plus a penalty for a looser match and for extra words,
  // divided by the category weight. So "bazilika" at Deák tér finds the basilica 320 m away before its treasury, a
  // souvenir shop named Bazilika and another basilica 10 km away, and "gyogyszertar" a pharmacy 490 m away before one
  // with the same name 16 km away. Every match is ranked (about 28,000 names, a few milliseconds).
  const ref = state.center ?? DEAK_TER;
  const hits: { i: number; cost: number }[] = [];
  for (let i = 0; i < searchRows.length; i++) {
    const f = searchFolded[i];
    if (!f.includes(words[0])) continue; // the cheap test first
    const d = distanceM(ref, { lat: searchRows[i][3], lon: searchRows[i][4] });
    const cost = searchCost(f, searchNames[i], words, d, CATEGORY_WEIGHT[searchRows[i][2]]);
    if (cost !== null) hits.push({ i, cost });
  }
  hits.sort((a, b) => a.cost - b.cost || a.i - b.i);
  out.innerHTML = hits.length
    ? hits.slice(0, 30).map(({ i }) => {
      const [name, alt, cat, lat, lon, id] = searchRows![i];
      const d = distanceM(ref, { lat, lon });
      return `<li class="row" style="--cat:${CATEGORY_COLOR[cat]}"><button type="button" class="row-main" data-id="${esc(id)}" data-lat="${lat}" data-lon="${lon}">
        <span class="disc">${categoryIcon(cat)}</span><span class="txt"><span class="name">${esc(name)}</span>${alt ? `<span class="alt">${esc(alt)}</span>` : ''}<span class="meta"><span class="kind">${esc(s.categories[cat])}</span></span></span>
        <span class="dist">${longDistanceHtml(d)}</span></button></li>`;
    }).join('')
    : `<li class="none">${esc(s.searchEmpty)}</li>`;
  if (hits.length > 30) { more.hidden = false; more.textContent = s.searchMore(30, hits.length); }
}

function closeSearch(refocus = true) {
  if ($('#search').hidden) return;
  $('#search').hidden = true;
  layerClosed('search');
  syncInert();
  if (refocus && searchOpener?.isConnected) searchOpener.focus({ preventScroll: true });
}

// ---------- about ----------

let aboutOpener: HTMLElement | null = null;

function closeAbout() {
  if ($('#about').hidden) return;
  $('#about').hidden = true;
  layerClosed('about');
  syncInert();
  if (aboutOpener?.isConnected) aboutOpener.focus({ preventScroll: true });
}

function openAbout() {
  const s = t();
  if ($('#about').hidden) aboutOpener = document.activeElement as HTMLElement;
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
  $('#about').setAttribute('aria-label', s.aboutTitle);
  if ($('#about').hidden) { $('#about').hidden = false; layerOpened('about'); syncInert(); }
  $('#btn-about-close').onclick = closeAbout;
  $('#btn-about-close').focus({ preventScroll: true });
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
  // Both languages, the one you are reading filled in, as in the About panel.
  for (const el of document.querySelectorAll<HTMLElement>('#btn-lang [data-l]')) el.classList.toggle('on', el.dataset.l === state.ui);
  $('#btn-lang').setAttribute('aria-label', s.languageSwitch);
  $('#results-title').textContent = `Kilátó · ${s.tagline}`;
  $('#loading-text').textContent = s.loadingPlaces;
  $('#btn-search .sr').textContent = s.search;
  $('#btn-about .sr').textContent = s.about;
  $('#btn-search-close .sr').textContent = s.close;
  $('#btn-about2').textContent = s.about;
  $('#intro h1').textContent = dataMismatch ? s.newVersionTitle : noData ? s.noDataTitle : metaFailed ? s.loadErrorTitle : s.askTitle;
  $('#intro .lead').textContent = dataMismatch ? s.newVersion : noData ? s.noData : metaFailed ? s.loadError : s.askBody;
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
$('#btn-skip').onclick = () => goManual(DEAK_TER, { zoom: 15 });
$('#btn-me').onclick = backToMe;
$('#btn-look').onclick = () => { const c = map.getCenter(); goManual({ lat: c.lat, lon: c.lng }, { fit: false }); };
$('#btn-lang').onclick = () => setLang(state.ui === 'hu' ? 'en' : 'hu');
$('#btn-about').onclick = openAbout;
$('#btn-about2').onclick = openAbout;
$('#btn-search').onclick = openSearch;
$('#btn-search-close').onclick = () => closeSearch();
$('#q').addEventListener('input', runSearch);
// Enter opens the first hit; the down arrow walks into the hits and up and down move between them.
$('#q').addEventListener('keydown', (e) => {
  const first = $('#search-results').querySelector<HTMLButtonElement>('button[data-id]');
  if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
  else if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
});
$('#search-results').addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const all = [...$('#search-results').querySelectorAll<HTMLButtonElement>('button[data-id]')];
  const i = all.indexOf(document.activeElement as HTMLButtonElement);
  if (i < 0) return;
  e.preventDefault();
  if (e.key === 'ArrowUp' && i === 0) $('#q').focus();
  else all[Math.min(all.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus();
});
$('#search-results').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-id]');
  if (!b) return;
  closeSearch(false);
  // The place asked for must show, so the filters step aside: every category, every kind, open or not.
  list = toggleCategory(list, null);
  for (const f of FEATURES) f.reset?.();
  goManual({ lat: Number(b.dataset.lat), lon: Number(b.dataset.lon) }, { zoom: 16 });
  opener = { el: $('#btn-search') };
  state.selected = b.dataset.id!;
  focusOnBuild = true;
});
// A tap on the dark area beside an overlay closes it.
for (const id of ['#search', '#about']) $(id).addEventListener('click', (e) => { if (e.target === e.currentTarget) (id === '#search' ? closeSearch() : closeAbout()); });
$('#chips').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-cat]');
  if (!b) return;
  const c = b.dataset.cat as Category | '';
  list = toggleCategory(list, c || null);
  state.shown = PAGE;
  userChange = true;
  fitPending = true;
  scheduleBuild(true);
});
$('#lead-tools').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('[data-feature]');
  if (!b) return;
  userChange = true;
  FEATURES.find((f) => f.id === b.dataset.feature)?.onTool?.(b, featureCtx);
});
$('#feature-notes').addEventListener('click', (e) => {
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
$('#results .order').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-order]');
  if (!b) return;
  list = setOrder(list, b.dataset.order as Order);
  state.shown = PAGE;
  userChange = true;
  fitPending = true;
  scheduleBuild(true);
});
$('#list').addEventListener('click', (e) => {
  const li = (e.target as HTMLElement).closest<HTMLElement>('.row');
  if (!li || li.classList.contains('skel')) return;
  const id = li.dataset.id!;
  select(state.selected === id ? null : id, false, true);
  const p = state.rows.find((r) => r.place.id === id)?.place;
  if (p && state.selected) showOnMap(p);
});
$('#nownear').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLElement>('.nn-card');
  if (!b) return;
  const p = state.rows.find((r) => r.place.id === b.dataset.id)?.place;
  if (!p) return;
  select(p.id, false, true);
  showOnMap(p);
});
$('#more').addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('#btn-more')) return;
  state.shown += PAGE * 2;
  renderResults();
  drawMap();
});
// Esc closes the top layer: About, then search, then the sheet.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (!$('#about').hidden) closeAbout();
  else if (!$('#search').hidden) closeSearch();
  else if (state.selected) select(null);
});
// The order switch is a radio group: the arrow keys choose and move focus, as in a native one.
$('#results .order').addEventListener('keydown', (e) => {
  const k = (e as KeyboardEvent).key;
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;
  e.preventDefault();
  const next: Order = k === 'ArrowLeft' || k === 'ArrowUp' ? 'nearest' : 'relevant';
  $<HTMLButtonElement>(`#results .order [data-order=${next}]`).focus();
  if (state.order === next) return;
  list = setOrder(list, next);
  state.shown = PAGE;
  userChange = true;
  fitPending = true;
  scheduleBuild(true);
});

// Open now changes with the clock: rebuild every minute, and when the page comes back into view.
setInterval(() => { if (state.center) scheduleBuild(true); }, 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.center) scheduleBuild(true); });

// ---------- start ----------

/** The place data could not be reached at start: the first screen says so and its button tries again. */
let metaFailed = false;
/** Dev server only: public/data was never built in this checkout. */
let noData = false;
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
    rows: () => state.rows.map((r) => ({ id: r.place.id, name: r.place.name ?? '', lat: r.place.lat, lon: r.place.lon, cat: r.place.cat, kind: r.place.kind, open: r.hours?.state ?? null, wiki: !!r.place.wiki, distance: r.distance })),
    /** The part of the world the map shows. */
    view: () => { const b = map.getBounds(); return { north: b.getNorth(), south: b.getSouth(), west: b.getWest(), east: b.getEast() }; },
    center: () => (state.center ? { ...state.center } : null),
    markers: () => [...markers.keys()],
    /** Where a place's marker is drawn, in pixels from the map's top left corner, so a test can tap it. */
    point: (id: string) => { const e = markers.get(id); if (!e) return null; const pt = map.latLngToContainerPoint(e.m.getLatLng()); return { x: pt.x, y: pt.y }; },
    /** The places drawn as full markers, which take taps; the rest are dots. */
    pins: () => [...markers].filter(([, e]) => e.big).map(([id]) => id),
    mode: () => state.mode,
  }),
});
