"""Pull Budapest's places and its boundary out of an OpenStreetMap extract.

Reads a .osm.pbf file (the weekly Hungary extract from Geofabrik) and writes two files:
  <out>/osm-places.ndjson   one JSON object per candidate place: id, lat, lon and the tags Kilátó uses
  <out>/boundary.json       Budapest's administrative boundary as GeoJSON-style polygons ([lon, lat] rings)

Classification into categories happens later, in Node, with the same code the page uses. This step only keeps
objects that carry one of the place keys and lie inside a box around Budapest, so it stays fast and dumb.

Three passes over the file: relations (to find the boundary and multipolygon places), then nodes and ways with
the place keys, then the member ways of those relations. Each pass is filtered in C++ before Python sees it.
"""

import json
import sys
import time
from pathlib import Path

import osmium
import osmium.filter

# A box generously around Budapest (west, south, east, north). The boundary polygon makes the final cut.
BOX = (18.90, 47.33, 19.36, 47.62)
PLACE_KEYS = ("amenity", "shop", "tourism", "historic", "leisure", "craft", "healthcare")
KEEP_TAGS = set(PLACE_KEYS) | {
    "name", "name:en", "name:hu", "brand", "operator", "opening_hours", "wikipedia", "wikidata",
    "memorial", "cuisine", "addr:street", "addr:housenumber", "addr:place", "building", "religion",
    "disused", "abandoned", "access",
}
BUDAPEST_REL_NAMES = {"Budapest"}


def in_box(lon, lat):
    return BOX[0] <= lon <= BOX[2] and BOX[1] <= lat <= BOX[3]


def kept_tags(tags):
    return {t.k: t.v for t in tags if t.k in KEEP_TAGS}


def ring_centroid(coords):
    """Area centroid of a closed ring of (lon, lat); falls back to the mean for degenerate rings."""
    if len(coords) < 4:
        lon = sum(c[0] for c in coords) / len(coords)
        lat = sum(c[1] for c in coords) / len(coords)
        return lon, lat, 0.0
    a = cx = cy = 0.0
    x0, y0 = coords[0]
    for (x1, y1), (x2, y2) in zip(coords, coords[1:]):
        # shift to the first point for numeric stability
        x1, y1, x2, y2 = x1 - x0, y1 - y0, x2 - x0, y2 - y0
        cross = x1 * y2 - x2 * y1
        a += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    if abs(a) < 1e-14:
        lon = sum(c[0] for c in coords) / len(coords)
        lat = sum(c[1] for c in coords) / len(coords)
        return lon, lat, 0.0
    return cx / (3 * a) + x0, cy / (3 * a) + y0, abs(a) / 2


def assemble_rings(ways):
    """Join way coordinate lists end to end into closed rings. Returns (rings, leftover_count)."""
    pending = [list(w) for w in ways if len(w) >= 2]
    rings = []
    while pending:
        ring = pending.pop()
        changed = True
        while ring[0] != ring[-1] and changed:
            changed = False
            for i, w in enumerate(pending):
                if w[0] == ring[-1]:
                    ring += w[1:]
                elif w[-1] == ring[-1]:
                    ring += w[-2::-1]
                elif w[-1] == ring[0]:
                    ring = w[:-1] + ring
                elif w[0] == ring[0]:
                    ring = w[:0:-1] + ring
                else:
                    continue
                pending.pop(i)
                changed = True
                break
        if ring[0] == ring[-1] and len(ring) >= 4:
            rings.append(ring)
    return rings


def point_in_ring(lon, lat, ring):
    inside = False
    j = len(ring) - 1
    for i in range(len(ring)):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def main(pbf, out_dir):
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()

    # Pass 1: relations. The Budapest boundary, and multipolygon places.
    boundary_rel = None
    poly_places = {}  # relation id -> (tags, [outer way ids])
    needed_ways = set()
    rel_filter = osmium.filter.KeyFilter("boundary", "type")
    for rel in osmium.FileProcessor(pbf, osmium.osm.RELATION).with_filter(rel_filter):
        tags = rel.tags
        if (tags.get("boundary") == "administrative" and tags.get("name") in BUDAPEST_REL_NAMES
                and tags.get("admin_level") in ("6", "7", "8")):
            # prefer the lowest admin level that is called Budapest (the city, not a district)
            if boundary_rel is None or int(tags.get("admin_level")) < boundary_rel[1]:
                outers = [m.ref for m in rel.members if m.type == "w" and m.role in ("outer", "")]
                inners = [m.ref for m in rel.members if m.type == "w" and m.role == "inner"]
                boundary_rel = (rel.id, int(tags.get("admin_level")), outers, inners)
        elif tags.get("type") == "multipolygon" and any(k in tags for k in PLACE_KEYS):
            outers = [m.ref for m in rel.members if m.type == "w" and m.role in ("outer", "")]
            if outers:
                poly_places[rel.id] = (kept_tags(tags), outers)
    if boundary_rel is None:
        sys.exit("No administrative boundary named Budapest in this file.")
    needed_ways.update(boundary_rel[2])
    needed_ways.update(boundary_rel[3])
    for _, (_, outers) in poly_places.items():
        needed_ways.update(outers)
    t1 = time.time()
    print(f"pass 1: relation {boundary_rel[0]} (admin_level {boundary_rel[1]}), {len(poly_places)} multipolygon places, {t1 - t0:.0f}s", flush=True)

    # Pass 2: nodes and ways with a place key, with node locations for the ways.
    places = []
    place_filter = osmium.filter.KeyFilter(*PLACE_KEYS)
    fp = (osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY)
          .with_locations("sparse_mem_array")
          .with_filter(place_filter))
    way_coords = {}
    for obj in fp:
        if obj.is_node():
            loc = obj.location
            if not loc.valid() or not in_box(loc.lon, loc.lat):
                continue
            places.append({"id": f"n{obj.id}", "lat": round(loc.lat, 6), "lon": round(loc.lon, 6), "tags": kept_tags(obj.tags)})
        elif obj.is_way():
            try:
                coords = [(n.lon, n.lat) for n in obj.nodes]
            except osmium.InvalidLocationError:
                continue
            if not coords:
                continue
            if obj.id in needed_ways:
                way_coords[obj.id] = coords
            if coords[0] == coords[-1] and len(coords) >= 4:
                lon, lat, _ = ring_centroid(coords)
            else:
                mid = coords[len(coords) // 2]
                lon, lat = mid
            if not in_box(lon, lat):
                continue
            places.append({"id": f"w{obj.id}", "lat": round(lat, 6), "lon": round(lon, 6), "tags": kept_tags(obj.tags)})
    t2 = time.time()
    print(f"pass 2: {len(places)} nodes and ways with a place key in the box, {t2 - t1:.0f}s", flush=True)

    # Pass 3: the member ways of the boundary and of multipolygon places (most carry no place key).
    missing = needed_ways - set(way_coords)
    if missing:
        fp = (osmium.FileProcessor(pbf, osmium.osm.NODE | osmium.osm.WAY)
              .with_locations("sparse_mem_array")
              .with_filter(osmium.filter.IdFilter(missing).enable_for(osmium.osm.WAY))
              .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY)))
        for w in fp:
            try:
                way_coords[w.id] = [(n.lon, n.lat) for n in w.nodes]
            except osmium.InvalidLocationError:
                pass
    t3 = time.time()
    print(f"pass 3: {len(way_coords)} of {len(needed_ways)} member ways, {t3 - t2:.0f}s", flush=True)

    # Boundary polygons: assemble outer rings, then assign inner rings to the outer that contains them.
    outer_rings = assemble_rings([way_coords[w] for w in boundary_rel[2] if w in way_coords])
    inner_rings = assemble_rings([way_coords[w] for w in boundary_rel[3] if w in way_coords])
    if not outer_rings:
        sys.exit("The Budapest boundary did not assemble into a closed ring.")
    polygons = [[[list(c) for c in ring]] for ring in outer_rings]
    for inner in inner_rings:
        for poly in polygons:
            if point_in_ring(inner[0][0], inner[0][1], poly[0]):
                poly.append([list(c) for c in inner])
                break

    # Multipolygon places: the centroid of their largest outer ring.
    for rid, (tags, outers) in poly_places.items():
        rings = assemble_rings([way_coords[w] for w in outers if w in way_coords])
        if not rings:
            continue
        best = max((ring_centroid(r) for r in rings), key=lambda c: c[2])
        lon, lat = best[0], best[1]
        if in_box(lon, lat):
            places.append({"id": f"r{rid}", "lat": round(lat, 6), "lon": round(lon, 6), "tags": tags})

    # Keep only places inside Budapest.
    def inside(lon, lat):
        for poly in polygons:
            if point_in_ring(lon, lat, poly[0]) and not any(point_in_ring(lon, lat, h) for h in poly[1:]):
                return True
        return False

    kept = [p for p in places if inside(p["lon"], p["lat"])]
    with open(out / "osm-places.ndjson", "w", encoding="utf-8") as f:
        for p in kept:
            f.write(json.dumps(p, ensure_ascii=False, separators=(",", ":")) + "\n")
    with open(out / "boundary.json", "w", encoding="utf-8") as f:
        json.dump({"relation": boundary_rel[0], "adminLevel": boundary_rel[1], "polygons": polygons}, f, separators=(",", ":"))
    t4 = time.time()
    print(f"done: {len(kept)} places inside Budapest ({len(places) - len(kept)} outside the boundary), "
          f"{len(polygons)} boundary polygon(s), {t4 - t0:.0f}s total", flush=True)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit("usage: extract.py <file.osm.pbf> <out-dir>")
    main(sys.argv[1], sys.argv[2])
