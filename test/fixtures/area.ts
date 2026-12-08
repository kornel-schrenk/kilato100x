// The small area around Deák tér that test/fixtures/osm-deak.ndjson and test/fixtures/wiki/ were recorded for:
// about 780 m north to south and 750 m east to west.
export const AREA = { south: 47.4944, west: 19.049, north: 47.5014, east: 19.059 };
export const AREA_RING: [number, number][] = [
  [AREA.west, AREA.south], [AREA.east, AREA.south], [AREA.east, AREA.north], [AREA.west, AREA.north], [AREA.west, AREA.south],
];
