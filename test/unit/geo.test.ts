import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cellKey, cellOf, cellsForCircle, degreeSpan, distanceM, inPolygons, RADIUS_M, roundDistance, type Polygon } from '../../src/core/geo.ts';

// Hand calculation: haversine with R = 6371008.8 m, so 2R = 12,742,017.6 m. cos(47.5°) = 0.675590.
// Deák tér (47.4979, 19.054) to Vörösmarty tér (47.4963, 19.0503):
//   dLat = -0.0016° = -2.79253e-5 rad, dLon = -0.0037° = -6.45772e-5 rad, cos 47.4979° = 0.675617, cos 47.4963° = 0.675638
//   a = (1.396263e-5)² + 0.456476 · (3.22886e-5)² = 1.94955e-10 + 4.75902e-10 = 6.70857e-10, √a = 2.590091e-5
//   d = 12,742,017.6 · 2.590091e-5 = 330.03 m
// Deák tér to Nyugati pályaudvar (47.5104, 19.0566): dLat = 0.0125° = 2.18166e-4 rad, dLon = 0.0026° = 4.53786e-5 rad,
//   cos 47.5104° = 0.675561, a = 1.18991e-8 + 0.456491 · 5.14804e-10 = 1.21341e-8, √a = 1.10155e-4, d = 1,403.6 m
// Deák tér to Újpest centre (47.5600, 19.0890): dLat = 0.0621° = 1.083849e-3 rad, dLon = 0.035° = 6.10865e-4 rad,
//   cos 47.56° = 0.674818, a = 2.93682e-7 + 0.455922 · 9.32891e-8 = 3.362146e-7, √a = 5.79840e-4, d = 7,388.3 m
test('distances match a hand calculation within 1 m', () => {
  const deak = { lat: 47.4979, lon: 19.054 };
  assert.ok(Math.abs(distanceM(deak, { lat: 47.4963, lon: 19.0503 }) - 330.03) < 1);
  assert.ok(Math.abs(distanceM(deak, { lat: 47.5104, lon: 19.0566 }) - 1403.6) < 1);
  assert.ok(Math.abs(distanceM(deak, { lat: 47.56, lon: 19.089 }) - 7388.3) < 1);
});

test('distance is symmetric and zero for the same point', () => {
  const a = { lat: 47.5, lon: 19.05 }, b = { lat: 47.51, lon: 19.07 };
  assert.equal(distanceM(a, a), 0);
  assert.equal(distanceM(a, b), distanceM(b, a));
});

test('the 1000 m edge: 999 m in, 1001 m out', () => {
  // One metre of latitude is 1 / 111195.08 degrees on this sphere.
  const c = { lat: 47.5, lon: 19.05 };
  const north = (m: number) => ({ lat: c.lat + m / 111195.08, lon: c.lon });
  assert.ok(distanceM(c, north(999)) <= RADIUS_M);
  assert.ok(distanceM(c, north(1001)) > RADIUS_M);
  assert.ok(Math.abs(distanceM(c, north(1000)) - 1000) < 0.01);
});

test('every point within 1 km lies in one of the cells the circle loads', () => {
  const c = { lat: 47.4979, lon: 19.054 };
  const keys = new Set(cellsForCircle(c).map(cellKey));
  for (let deg = 0; deg < 360; deg += 7.5) {
    for (const m of [0, 250, 600, 999]) {
      const rad = (deg * Math.PI) / 180;
      const p = { lat: c.lat + (m * Math.cos(rad)) / 111195.08, lon: c.lon + (m * Math.sin(rad)) / (111195.08 * Math.cos((c.lat * Math.PI) / 180)) };
      assert.ok(keys.has(cellKey(cellOf(p))), `${deg}° ${m} m`);
    }
  }
  assert.ok(keys.size <= 9);
});

test('cell keys are stable at cell edges', () => {
  assert.equal(cellKey(cellOf({ lat: 47.5, lon: 19.05 })), '4750_1270');
  assert.equal(cellKey(cellOf({ lat: 47.4999999, lon: 19.0499999 })), '4749_1269');
});

test('point in polygon with a hole', () => {
  const square: Polygon = [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]];
  assert.equal(inPolygons({ lon: 1, lat: 1 }, [square]), true);
  assert.equal(inPolygons({ lon: 5, lat: 5 }, [square]), false);
  assert.equal(inPolygons({ lon: 11, lat: 5 }, [square]), false);
});

test('rounded distances for display', () => {
  assert.equal(roundDistance(3), 0);
  assert.equal(roundDistance(6), 10);
  assert.equal(roundDistance(84), 80);
  assert.equal(roundDistance(85), 90);
  assert.equal(roundDistance(999), 1000);
});

test('the spec constants: a 1,000 m circle, and a degree span worked out on the same sphere', () => {
  assert.equal(RADIUS_M, 1000);
  const c = { lat: 47.5, lon: 19.05 };
  assert.ok(distanceM(c, { lat: c.lat + 1000.5 / 111195.08, lon: c.lon }) > RADIUS_M, '1000.5 m is out');
  // 1000 m of latitude is 1000 / 111195.08 = 0.00899320 degrees; of longitude at 47.5° that over cos 47.5° = 0.675590.
  const span = degreeSpan(47.5, 1000);
  assert.ok(Math.abs(span.dLat - 0.0089932) < 1e-7, `dLat ${span.dLat}`);
  assert.ok(Math.abs(span.dLon - 0.0089932 / 0.67559) < 1e-6, `dLon ${span.dLon}`);
});

test('point in polygon on slanted edges, and an empty polygon', () => {
  // A right triangle with its long edge on the line lon + lat = 10.
  const tri: Polygon = [[[0, 0], [10, 0], [0, 10], [0, 0]]];
  for (const [lon, lat, inside] of [[4, 4, true], [6, 6, false], [5, 4.9, true], [5, 5.1, false], [1, 8.9, true], [1, 9.1, false], [8.9, 1, true], [9.1, 1, false], [-0.1, 5, false], [5, -0.1, false]] as const) {
    assert.equal(inPolygons({ lon, lat }, [tri]), inside, `${lon}, ${lat}`);
  }
  // A concave L shape: the notch at the top right is outside.
  const ell: Polygon = [[[0, 0], [10, 0], [10, 4], [4, 4], [4, 10], [0, 10], [0, 0]]];
  assert.equal(inPolygons({ lon: 2, lat: 8 }, [ell]), true);
  assert.equal(inPolygons({ lon: 8, lat: 2 }, [ell]), true);
  assert.equal(inPolygons({ lon: 8, lat: 8 }, [ell]), false);
  assert.equal(inPolygons({ lon: 1, lat: 1 }, [[]]), false);
  assert.equal(inPolygons({ lon: 1, lat: 1 }, [[], tri]), true);
});

test('rounded distances at the 5 m edge', () => {
  assert.equal(roundDistance(4.99), 0);
  assert.equal(roundDistance(5), 10);
  assert.equal(roundDistance(5.5), 10);
  assert.equal(roundDistance(14.9), 10);
  assert.equal(roundDistance(15), 20);
});
