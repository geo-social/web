"""Build the two compact files that the Consensus Regions app loads.

Run from any folder:  python consensus_regions/tools/build_data.py

Input (data/):  consensusregion_v0.csv  region number of each county for the 625 weight combinations
                consensusregion.csv     color of each county for the same combinations
                summary_web.csv         modularity of each combination
                contiguous_counties_2019_topo_simplified40.json, Cities4.json
Output (data/): regions.json   counties grouped by identical results, and one string per distinct result
                counties.json  county outlines in Albers Equal Area (ESRI:102003), in units of 100 m
"""
import csv
import json
import math
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
UNIT = 100  # meters
FIRST = 40  # first character code used for region numbers; "\\" is skipped below


def albers():
    """Forward Albers Equal Area projection, GRS80, with the ESRI:102003 parameters."""
    a, f = 6378137.0, 1 / 298.257222101
    e2 = 2 * f - f * f
    e = math.sqrt(e2)
    p1, p2, p0, l0 = (math.radians(v) for v in (29.5, 45.5, 37.5, -96))

    def m(p):
        return math.cos(p) / math.sqrt(1 - e2 * math.sin(p) ** 2)

    def q(p):
        s = math.sin(p)
        return (1 - e2) * (s / (1 - e2 * s * s) - math.log((1 - e * s) / (1 + e * s)) / (2 * e))

    n = (m(p1) ** 2 - m(p2) ** 2) / (q(p2) - q(p1))
    c = m(p1) ** 2 + n * q(p1)
    r0 = a * math.sqrt(c - n * q(p0)) / n

    def forward(lon, lat):
        r = a * math.sqrt(c - n * q(math.radians(lat))) / n
        t = n * (math.radians(lon) - l0)
        return round(r * math.sin(t) / UNIT), round((r0 - r * math.cos(t)) / UNIT)

    return forward


def read_csv(name):
    with open(DATA / name, newline="", encoding="utf-8") as fh:
        return list(csv.reader(fh))


def write(name, obj):
    text = json.dumps(obj, separators=(",", ":"), ensure_ascii=False)
    (DATA / name).write_text(text, encoding="utf-8", newline="\n")
    print(name, len(text.encode("utf-8")), "bytes")


def label(p):
    """County name with the right kind of area (parish, independent city, district)."""
    name, state, code = p["NAME"], p["STATE_NAME"], int(p["CNTY_FIPS"])
    if state == "District of Columbia":
        return "Washington, DC"
    if state == "Louisiana":
        return f"{name} Parish, {state}"
    if code >= 500 and state in ("Virginia", "Maryland", "Missouri", "Nevada"):
        return f"{name}, {state}" if name.lower().endswith(" city") else f"{name} (city), {state}"
    return f"{name} County, {state}"


def main():
    forward = albers()
    topo = json.loads((DATA / "contiguous_counties_2019_topo_simplified40.json").read_text(encoding="utf-8"))
    sx, sy = topo["transform"]["scale"]
    tx, ty = topo["transform"]["translate"]
    geometries = sorted(topo["objects"]["contiguous_counties_2019"]["geometries"], key=lambda g: g["properties"]["FIPS"])

    # Outlines: absolute quantized degrees -> projected units, stored as differences. Points that fall together are dropped.
    arcs = []
    for arc in topo["arcs"]:
        x = y = 0
        points = []
        for dx, dy in arc:
            x, y = x + dx, y + dy
            p = forward(x * sx + tx, y * sy + ty)
            if not points or p != points[-1]:
                points.append(p)
        flat, last = [], (0, 0)
        for p in points:
            flat += [p[0] - last[0], p[1] - last[1]]
            last = p
        arcs.append(flat)

    ids, colors = read_csv("consensusregion_v0.csv"), read_csv("consensusregion.csv")
    if ids[0] != colors[0]:
        raise SystemExit("The two region files have different columns.")
    id_of = {row[0].zfill(5): row[1:] for row in ids[1:]}
    color_of = {row[0].zfill(5): row[1:] for row in colors[1:]}

    # Counties that are in the same region in every combination form one group.
    groups, group_rows, counties, states = {}, [], [], []
    for g in geometries:
        p = g["properties"]
        fips = p["FIPS"]
        key = tuple(id_of[fips]) + tuple(color_of[fips])
        if key not in groups:
            groups[key] = len(group_rows)
            group_rows.append(fips)
        if p["STATE_NAME"] not in states:
            states.append(p["STATE_NAME"])
        polygons = [g["arcs"]] if g["type"] == "Polygon" else g["arcs"]
        rings = [ring for polygon in polygons for ring in polygon]
        counties.append([fips, label(p), states.index(p["STATE_NAME"]), p["POPULATION"], groups[key], rings])

    palette, results, seen, lookup = [], [], {}, {}
    for j, name in enumerate(ids[0][1:]):
        column = [int(id_of[f][j]) for f in group_rows]
        color_by_id = {}
        for f, i in zip(group_rows, column):
            color = color_of[f][j].lower()
            if color_by_id.setdefault(i, color) != color:
                raise SystemExit(f"{name}: region {i} has two colors.")
        for color in color_by_id.values():
            if color not in palette:
                palette.append(color)
        codes = [FIRST + i + (FIRST + i >= 92) for i in column]
        text = "".join(map(chr, codes))
        used = sorted(color_by_id)
        entry = (text, tuple(used), tuple(palette.index(color_by_id[i]) for i in used))
        if entry not in seen:
            seen[entry] = len(results)
            results.append(list(entry))
        lookup[name[1:]] = seen[entry]

    modularity = {}
    for row in read_csv("summary_web.csv")[1:]:
        try:
            modularity[row[0][1:]] = round(float(row[2]), 4)
        except ValueError:
            modularity[row[0][1:]] = None  # states: not the result of community detection
    keys = [f"{c}{m}{t}{s}" for c in range(5) for m in range(5) for t in range(5) for s in range(5)]

    cities = []
    for f in json.loads((DATA / "Cities4.json").read_text(encoding="utf-8"))["features"]:
        p = f["properties"]
        if p["ST"] not in ("AK", "HI"):
            cities.append([p["NAME"], *forward(*f["geometry"]["coordinates"][:2]), p["POPULATION"]])
    cities.sort(key=lambda c: -c[3])

    write("regions.json", {"first": FIRST, "palette": palette, "results": results,
                           "result": [lookup[k] for k in keys], "modularity": [modularity[k] for k in keys]})
    write("counties.json", {"unit": UNIT, "states": states, "arcs": arcs, "counties": counties, "cities": cities})
    print(len(counties), "counties,", len(group_rows), "groups,", len(results), "distinct results")


if __name__ == "__main__":
    main()
