#!/usr/bin/env python3
"""Build the two local public map assets. Uses only the Python standard library.

Run python3 -IB build.py /path/to/empty-public-downloads --download to retrieve
and verify the listed public inputs. Without --download, the same inputs must
already be present. GeoNames refreshes its dumps daily. A source update requires
reviewing the new digests, testing the matches and regenerating both assets.
No network access or regeneration is necessary for installation or restoration.
"""
import argparse
import csv
from collections import defaultdict
from hashlib import sha256
import io
import json
import math
from pathlib import Path
import unicodedata
from urllib.request import urlopen
from zipfile import ZipFile
import zlib

NATURAL = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/"
NAMES = "https://download.geonames.org/export/dump/"
HERE = Path(__file__).resolve().parent
US_FILE = "2025_Gaz_cousubs_national.zip"
US_BASE = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2025_Gazetteer/"
SOURCES = {
    US_FILE: "5e498edbf27e2426ec6661415851ea42c6a635f3cc3a2b79eccc2c3c19b2892e",
    "IPN_GB_2024.zip": "5b6b720e7eb183d878b0a440976d806c5bac97cf942269f165400756af7f8afc",
    "cgn_ab_csv_eng.zip": "6c7617bba01bced7e6b24a53d50193bb3dea177216705d3ffec884855b57103e",
    "cgn_bc_csv_eng.zip": "cbb870c32b49ee27e7ec8f8cd238e8f09546776fd8e78c7ab8e93072ec594a8c",
    "cgn_mb_csv_eng.zip": "ebd02d388ad0d53b38f30ab73b2c71642c70a1c5ce7c02dfbc740df0bf50d87f",
    "cgn_nb_csv_eng.zip": "bfd764931edeeb2318c44ed780b735f01c8b1b93803c09dca6b904c8e89d5e9f",
    "cgn_nl_csv_eng.zip": "2003b1c080958f663a935e590ab00e550748cc1f126fe45ffb58c55ddb61303a",
    "cgn_ns_csv_eng.zip": "f80f8abb712d1abb5c58871244afbba34317361c1bde74f8704c053893f91963",
    "cgn_nt_csv_eng.zip": "380563c0db349dd3b6ee1dc0d3d3711874c3a970c72b1ee84dbacf2a9ccc4e3a",
    "cgn_nu_csv_eng.zip": "dbb7f42210f1c3fbeb2191075548635ec97270e1e3908cc9dcb29fe6c51fceb9",
    "cgn_on_csv_eng.zip": "2778c1ca54d60f73f555a4bbe8563c88020f77acfa275f7ffd2ea0971367c540",
    "cgn_pe_csv_eng.zip": "a814718646407139e3b52f1ad993bad8848f67ad3ad3a054b224ab60928a1c3e",
    "cgn_qc_csv_eng.zip": "23ca41d5715239de186140f64e254ec065215bccab25dd8c026998922ef60621",
    "cgn_sk_csv_eng.zip": "86c673dbd9cd6c209efbed683579e34e9ca1ed0caee32b8420288ecdab75d649",
    "cgn_yt_csv_eng.zip": "2e5db7e2c49a5b538c34549568fe3317a9ff057f9fa7bf60d18ce173141d8c26",
    "cities500.zip": "91954fd823dcda6a595ce063abe35f235b759e8c542866ec1841650372584f55",
    "countryInfo.txt": "79f8f59ea01cbb40438bf1856dd6c2ff201f03f8fc72d0530b2646aaf603ef04",
    "admin1CodesASCII.txt": "f8f097f17c62ce2d751a235be3cae5ca5d099c5794d8eab3afb0385f08f05813",
    "admin2Codes.txt": "0540a6919d03dab1578f5ae0678a6187667076eb7d9d1044b8ca45e074db1810",
    "ne_50m_admin_0_countries.geojson": "3e458fc036ad0a66411f2c1e6cac49c5d7bfb81cb1123bc513b22511a2b7fdeb",
    "ne_50m_admin_1_states_provinces_lines.geojson": "72cca93c850d412628a5da4bc5ebfe21ba4d376eb34611bde6b623ee73f0fdcf",
    "ne_50m_admin_1_states_provinces.geojson": "69a0e06e640b2d505858ae1cb63034e4677f3000b35a98e16312932b98c426b9",
    "ne_50m_rivers_lake_centerlines.geojson": "f286e0ce978fde999ca2d7a78c764be08542e19b63cded52b05c12d5173ccc51",
    "ne_50m_lakes.geojson": "d350b75978b26fe839b797c2c529b2fb8f47fb3983c03f4964e36d5df9378a52",
}


def key(value):
    return "".join(c for c in unicodedata.normalize("NFKD", value.lower()) if c.isalnum())


def project(lon, lat):
    # Web Mercator coordinates in hundred-thousandths of the world width.
    phi = math.radians(max(-85.05113, min(85.05113, float(lat))))
    return round((float(lon) + 180) / 360 * 100000), round((1 - math.asinh(math.tan(phi)) / math.pi) * 50000)


def paths(features):
    """Small delta-encoded vector paths. Preserve holes and disjoint islands."""
    result = []
    for feature in features:
        geometry = feature["geometry"]
        kind, coords = geometry["type"], geometry["coordinates"]
        polygons = {"MultiPolygon": coords, "Polygon": [coords],
                    "MultiLineString": [[line] for line in coords], "LineString": [[coords]]}[kind]
        for polygon in polygons:
            lines = []
            for ring in polygon:
                xs, ys, deltas = [], [], []
                x, y = 0, 0
                for point in ring:
                    nx, ny = project(*point[:2])
                    if xs and x == nx and y == ny:
                        continue
                    deltas.extend((nx - x, ny - y))
                    x, y = nx, ny
                    xs.append(x)
                    ys.append(y)
                if not lines:
                    if not xs:
                        break
                    bounds = [min(xs), min(ys), max(xs), max(ys)]
                lines.append(deltas)
            if lines:
                result.append([*bounds, lines])
    return result


def write(name, obj):
    payload = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
    print(name, "uncompressed", len(payload), sha256(payload).hexdigest())
    (HERE / name).write_bytes(zlib.compress(payload, 9))


def representative(points):
    """A real settlement closest to the region's median projected coordinates."""
    x, y = [sorted(axis)[len(points) // 2] for axis in zip(*points)]
    return min(points, key=lambda p: ((p[0] - x) ** 2 + (p[1] - y) ** 2, p))


# Identifiers are public catalogue keys. Names and projected points are never
# sufficient to say two records are about the same settlement.
PROVINCES = dict(zip("ab bc mb nb nl ns on pe qc sk yt nt nu".split(),
                     "01 02 03 04 05 07 08 09 10 11 12 13 14".split()))
CGN = "https://ftp.maps.canada.ca/pub/nrcan_rncan/vector/geobase_cgn_toponyme/prov_csv_eng/"
IPN = "https://www.arcgis.com/sharing/rest/content/items/208d9884575647c29f0dd5a1184e711a/data"


def public_csv(payload, encoding):
    with ZipFile(io.BytesIO(payload)) as archive:
        source, = [f for f in archive.namelist() if f.lower().endswith(".csv")]
        with archive.open(source) as f:
            yield from csv.DictReader(io.TextIOWrapper(f, encoding=encoding, newline=""))


def place_line(alias, point, identifier, name, areas=()):
    values = [alias, str(point[0]), str(point[1]), identifier, name, "|".join(dict.fromkeys(areas))]
    if any("\t" in v or "\n" in v or "\r" in v for v in values):
        raise ValueError("Unexpected character in geographical data")
    return "\t".join(values).rstrip("\t")


def canadian_rows(inputs, rows):
    # A post office, railway stop or other facility does not identify a town.
    excluded = {"Post Office", "Former Post Office", "Military Post Office", "Metro Station", "Industrial Park",
                "Railway Point", "Railway Stop", "Former Railway Point", "Railway Junction", "Railway Yard",
                "Station", "Weather Station", "Research Station", "REM Station", "Customs Point", "Ski Area"}
    # Some municipalities have a second entry for the built-up community.
    # Keep the community point for these individually checked pairs only.
    counterparts = {
        "FEZYL": "FCHZX", "FEUZB": "FCWYG", "FEVNT": "FEOLW", "FEVNS": "FBLJL",
        "FEVJR": "FBUUF", "FEVMN": "FALRI", "AAVJK": "ABZKB", "ACGFS": "AACSW",
    }
    kept, paired = {}, {}
    for abbr, state in PROVINCES.items():
        for row in public_csv(inputs[f"cgn_{abbr}_csv_eng.zip"], "utf-8-sig"):
            term = row["Generic Term"]
            township = abbr == "on" and term == "Geographic Township"
            service = term == "Local Service District"
            if not (township or service) and (row["Generic Category"] != "Populated Place" or term in excluded):
                continue
            code = row["CGNDB ID"]
            name = row["Geographical Name"]
            locations = [p.strip() for p in row["Location"].split(";") if p.strip()]
            if code in counterparts:
                paired[counterparts[code]] = (state, name)
                continue
            kept[code] = (state, name)
            point = project(row["Longitude"], row["Latitude"])
            prefix = "township_" if township else "service_" if service else "ca_"
            rows["CA." + state + "."].append(place_line(key(name), point, prefix + code, name, locations))
    if any(kept.get(k) != v for k, v in paired.items()) or len(paired) != len(counterparts):
        raise ValueError("Recheck Canadian coverage and municipal counterparts")


def british_rows(inputs, rows, cities):
    # Do not turn electoral wards, civil parishes or split built-up areas
    # into additional towns. County history is per locality, never a blanket
    # substitution of modern counties for their historical predecessors.
    countries = {"England": "GB.ENG", "Scotland": "GB.SCT", "Wales": "GB.WLS"}
    local = defaultdict(list)
    variants = defaultdict(list)
    built = defaultdict(list)
    for row in public_csv(inputs["IPN_GB_2024.zip"], "cp1252"):
        kind = row["descnm"]
        if kind not in ("LOC", "BUA"):
            continue
        state = countries[row["ctry23nm"]]
        name = row["place23nm"]
        code = row["place23cd"]
        point = project(row["long"], row["lat"])
        areas = tuple(dict.fromkeys(row[k] for k in ("ctyhistnm", "cty61nm", "cty91nm",
                                                    "ctyltnm", "cty23nm", "lad23nm") if row[k]))
        if "Greater London" in areas:
            areas += ("London",)
        k = (state, key(name))
        if kind == "BUA":
            if row["splitind"] == "0" or key(row["lad23nm"]) == k[1]:
                built[k].append((point, areas))
            continue
        # The index supplies a shared sort name for alternative spellings.
        # Prefer its exact counterpart (e.g. Chester/Caer-Lleon). Do not
        # choose among conflicting coordinates assigned the same public ID.
        if point == (50000, 50000):
            continue
        rank = (key(name) != key(row["placesort"]), name.casefold(), name)
        variants[code].append((rank, state, name, point, areas))
    for code, entries in variants.items():
        if len({(state, point) for _, state, _, point, _ in entries}) != 1:
            continue
        _, state, label, point, areas = min(entries)
        for alias in sorted({key(name) for _, _, name, _, _ in entries} - {""}):
            local[state, alias].append(point)
            rows[state + "."].append(place_line(alias, point, code, label, areas))

    def nearby(p, q):
        # At GB latitudes the limit is roughly 3 km. Used only to avoid
        # duplicating a same-named settlement in two public catalogues.
        return (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 <= 12 ** 2

    for code, alias, point, gid, name in cities:
        k = (code.rsplit(".", 1)[0], alias)
        if any(nearby(p, point) for p in local[k]):
            continue
        candidates = [areas for p, areas in built[k] if nearby(p, point)]
        extra = candidates[0] if len(candidates) == 1 else ()
        rows[code].append(place_line(alias, point, gid, name, extra))


def us_townships(inputs, rows, districts):
    # The 2025 US Census file distinguishes a county subdivision from a
    # populated place. Keep active towns and townships with a verified county.
    with ZipFile(io.BytesIO(inputs[US_FILE])) as archive:
        with archive.open(US_FILE.replace(".zip", ".txt")) as f:
            for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8"), delimiter="|"):
                name, _, kind = row["NAME"].rpartition(" ")
                if not name or kind not in ("town", "township") or row["FUNCSTAT"] != "A":
                    continue
                code = "US." + row["USPS"] + "." + row["GEOID"][2:5]
                if not districts.get(code):
                    continue
                gid = ("usTown_" if kind == "town" else "township_") + row["GEOID"]
                point = project(row["INTPTLONG"], row["INTPTLAT"])
                rows[code].append(place_line(key(name), point, gid, name))


def disambiguate(rows, districts):
    # Label context comes only from this public catalogue. A spelling cannot
    # change the title, and no hidden family record can make a suffix appear.
    names, states, levels = {}, {}, {}
    def category(gid):
        return gid.split("_", 1)[0] if gid.startswith(("township_", "usTown_")) else "place"

    for code, lines in rows.items():
        state = code.rsplit(".", 1)[0]
        for line in lines:
            alias, _, _, gid, *_ = line.split("\t")
            by_country = code[:2], alias
            by_state = state, category(gid), alias
            first = names.setdefault(by_country, state)
            if first != state:
                names[by_country] = None
            other = states.setdefault(by_state, gid)
            if other != gid:
                states[by_state] = None
    for code, lines in rows.items():
        state = code.rsplit(".", 1)[0]
        for line in lines:
            alias, _, _, gid, *_ = line.split("\t")
            if states.get((state, category(gid), alias), gid) is None:
                levels[gid] = "district"
            elif names[code[:2], alias] is None:
                levels.setdefault(gid, "state")
    # Two localities can even share a historic county. Prefer the first
    # public qualifier that distinguishes the namesakes in the same state.
    # Always choose from the primary label so all aliases show the same title.
    variants = defaultdict(dict)
    for code, lines in rows.items():
        for line in lines:
            cols = line.split("\t")
            gid = cols[3]
            if levels.get(gid) != "district":
                continue
            label = key(cols[4])
            where = [districts.get(code, "")]
            if len(cols) > 5:
                where.extend(cols[5].split("|"))
            group = (code.rsplit(".", 1)[0], category(gid), label)
            variants[group][gid] = [w for w in dict.fromkeys(where) if w and key(w) != label]
    for places in variants.values():
        counts = defaultdict(set)
        for gid, areas in places.items():
            for area in areas:
                counts[key(area)].add(gid)
        for gid, areas in places.items():
            single = next((a for a in areas if len(counts[key(a)]) == 1), None)
            if single:
                levels[gid] = "district:" + single
    for lines in rows.values():
        for i, line in enumerate(lines):
            cols = line.split("\t")
            level = levels.get(cols[3])
            if level:
                lines[i] += "\t" * (7 - len(cols)) + level


def generate(inputs):
    def features(name):
        return json.loads(inputs[f"ne_50m_{name}.geojson"])["features"]

    def table(name):
        for line in inputs[name].decode().splitlines():
            if line and not line.startswith("#"):
                yield line.split("\t")

    countries = {r[0]: [r[4], r[1]] for r in table("countryInfo.txt")}
    regions = {k: [n, a] for k, n, a, *_ in table("admin1CodesASCII.txt")}
    districts = {k: n for k, n, *_ in table("admin2Codes.txt")}
    region_points, labels = {}, []
    references = {}
    # Independent reference points keep Regions separate from locality matching.
    by_name = {(code[:2], key(name)): code for code, names in regions.items() for name in names}
    land = features("admin_0_countries")
    for country in land:
        p = country["properties"]
        code = p["ISO_A2_EH"]
        if code in countries:
            countries[code].extend(x for x in [p["NAME_EN"], p["NAME_FR"]] if x)
        label = p["NAME"] if len(p["NAME_EN"] or "") > 22 else p["NAME_EN"]
        if code in countries and p["LABEL_X"] is not None and p["LABEL_Y"] is not None:
            # Several offshore territories share Australia's extended ISO code.
            if code not in references or p["ISO_A2"] == code:
                references[code] = project(p["LABEL_X"], p["LABEL_Y"])
        if label and p["LABEL_X"] is not None:
            labels.append([max(0, round(p["MIN_LABEL"] or 1)), "country",
                           *project(p["LABEL_X"], p["LABEL_Y"]), label, p["NAME_FR"] or label])
    for feature in features("admin_1_states_provinces"):
        p = feature["properties"]
        point = project(p["longitude"], p["latitude"])
        labels.append([5, "region", *point, p["name"], p["name_fr"] or p["name"]])
        identity = by_name.get((p["iso_a2"], key(p["name"])))
        if identity:
            references[identity] = point
        if p["iso_a2"] in ("US", "CA", "AU"):
            for code, names in regions.items():
                if code.startswith(p["iso_a2"] + ".") and key(p["name"]) in map(key, names):
                    region_points[code] = point
                    names.append(p["postal"])

    rows = defaultdict(list)
    settlements = defaultdict(list)
    british = []
    cities = []
    with ZipFile(io.BytesIO(inputs["cities500.zip"])) as archive:
        for line in archive.open("cities500.txt"):
            item = line.decode().rstrip("\n").split("\t")
            if len(item) != 19:
                raise ValueError("Unexpected GeoNames row")
            name, ascii_name, lon, lat, pop = item[1], item[2], item[5], item[4], int(item[14])
            point = project(lon, lat)
            if pop >= 10000 or item[7] == "PPLC":
                size = max(pop, 250000 if item[7] == "PPLC" else 0)
                threshold = 4 if size >= 1000000 else 6 if size >= 200000 else 7 if size >= 50000 else 8
                cities.append((size, [threshold, "city", *point, name, name]))
            code = ".".join((item[8], item[10], item[11]))
            state = code.rsplit(".", 1)[0]
            if state in regions and state not in references:
                settlements[state].append(point)
            if code in districts:
                settlements[code].append(point)
            if item[8] == "CA":
                continue
            for alias in sorted({key(name), key(ascii_name)} - {""}):
                gid = "gn_" + item[0]
                if state in ("GB.ENG", "GB.WLS", "GB.SCT"):
                    british.append((code, alias, point, gid, name))
                else:
                    rows[code].append(place_line(alias, point, gid, name))
    canadian_rows(inputs, rows)
    british_rows(inputs, rows, british)
    us_townships(inputs, rows, districts)
    disambiguate(rows, districts)
    for label in districts:
        if label in settlements:
            rows.setdefault(label, [])
    # Group by region so the worker can skip irrelevant cities without allocating
    # an in-memory index of a quarter million records for every tree.
    places = [[code, districts.get(code, ""), "\n".join(sorted(lines))] for code, lines in sorted(rows.items())]
    for code, points in sorted(settlements.items()):
        references[code] = representative(points)
    write("gazetteer.bin", [countries, regions, region_points, places, references])
    labels.sort()
    occupied = set()
    for pop, entry in sorted(cities, reverse=True):
        cell = (entry[2] // 115, entry[3] // 95)
        if pop >= 200000 or cell not in occupied:
            occupied.add(cell)
            labels.append(entry)
    write("basemap.bin", [paths(land), paths(features("admin_1_states_provinces_lines")),
                          paths(features("lakes")), labels, paths(features("rivers_lake_centerlines"))])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    data = {}
    for file, digest in SOURCES.items():
        source = args.directory / file
        if args.download and not source.exists():
            if file == US_FILE:
                url = US_BASE + file
            elif file == "IPN_GB_2024.zip":
                url = IPN
            elif file.startswith("cgn_"):
                url = CGN + file
            else:
                url = (NATURAL if file.endswith(".geojson") else NAMES) + file
            with urlopen(url, timeout=120) as req:
                raw = req.read()
            if sha256(raw).hexdigest() != digest:
                raise SystemExit("Public input changed. Review before updating " + file)
            source.write_bytes(raw)
        data[file] = source.read_bytes()
        if sha256(data[file]).hexdigest() != digest:
            raise SystemExit("Public input changed. Review before updating " + file)
    generate(data)
