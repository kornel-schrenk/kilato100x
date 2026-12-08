// Distances, the data grid and the Budapest boundary test. Pure functions, shared by the page and the weekly data build.

export type LatLon = { lat: number; lon: number };

/** Mean Earth radius in metres (IUGG). Haversine with this radius is within 0.5% of the ellipsoid for city distances. */
export const EARTH_RADIUS_M = 6371008.8;

/** The radius Kilátó looks around, in metres. */
export const RADIUS_M = 1000;

const toRad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance between two points, in metres. */
export function distanceM(a: LatLon, b: LatLon): number {
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

// The data grid. A cell is 0.01 degrees of latitude by 0.015 degrees of longitude, about 1.11 km by 1.13 km in Budapest.
// A 1 km circle therefore touches at most 3 by 3 cells. The file name of a cell is all a server ever sees of the position.
export const CELL_LAT = 0.01;
export const CELL_LON = 0.015;

export type CellId = { x: number; y: number };

export function cellOf(p: LatLon): CellId {
  return { x: Math.floor(p.lon / CELL_LON + 1e-9), y: Math.floor(p.lat / CELL_LAT + 1e-9) };
}

export function cellKey(c: CellId): string {
  return `${c.y}_${c.x}`;
}

/** Degrees of latitude and longitude that a distance in metres spans at a latitude. */
export function degreeSpan(lat: number, metres: number): { dLat: number; dLon: number } {
  const dLat = (metres / (Math.PI * EARTH_RADIUS_M)) * 180;
  const dLon = dLat / Math.max(0.01, Math.cos(toRad(lat)));
  return { dLat, dLon };
}

/** Every cell that a circle of `metres` around `p` can touch, row by row. */
export function cellsForCircle(p: LatLon, metres: number = RADIUS_M): CellId[] {
  const { dLat, dLon } = degreeSpan(p.lat, metres);
  return cellsForBox({ south: p.lat - dLat, north: p.lat + dLat, west: p.lon - dLon, east: p.lon + dLon });
}

export type Box = { south: number; west: number; north: number; east: number };

export function cellsForBox(b: Box): CellId[] {
  const lo = cellOf({ lat: b.south, lon: b.west });
  const hi = cellOf({ lat: b.north, lon: b.east });
  const out: CellId[] = [];
  for (let y = lo.y; y <= hi.y; y++) for (let x = lo.x; x <= hi.x; x++) out.push({ x, y });
  return out;
}

/** A polygon as rings of [lon, lat] pairs; the first ring is the outer one, the rest are holes. */
export type Polygon = number[][][];

function inRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True when the point lies inside any of the polygons (outer ring in, no hole contains it). */
export function inPolygons(p: LatLon, polygons: Polygon[]): boolean {
  for (const poly of polygons) {
    if (!poly.length || !inRing(p.lon, p.lat, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) if (inRing(p.lon, p.lat, poly[h])) inHole = true;
    if (!inHole) return true;
  }
  return false;
}

/** Rounds a distance for display: under 1 km to 10 m, never 0 m for a place you are not standing on. */
export function roundDistance(m: number): number {
  if (m < 5) return 0;
  return Math.max(10, Math.round(m / 10) * 10);
}
