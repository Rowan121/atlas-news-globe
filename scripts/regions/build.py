"""Build Atlas's international regional outlet layer. Build-time tools: pyshp 2.x, shapely 2.x."""
import argparse
import csv
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

import shapefile
import shapely
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parents[2]
ZENODO = "https://zenodo.org/records/18189311/files/"
BOUNDARIES = "ne_10m_admin_1_states_provinces.zip"
INPUTS = {
    "media_sources.csv": (ZENODO + "media_sources.csv?download=1", "4b9744c84e2293637d3c1b10b3f62338931c72e2a7b8b2dac70bab00b79fb5e9"),
    "collections.csv": (ZENODO + "geographic_collections.csv?download=1", "9fed39178c12f8843e9cd9f5ed47a8d0aca75231520461b2e351101c5de0bd32"),
    "memberships.csv": (ZENODO + "geographic_collection_to_media_source.csv?download=1", "e2595931d5956db03784ad1622918e31bd6e383a581b40e02dab1abf112634d4"),
    BOUNDARIES: ("https://naturalearth.s3.amazonaws.com/10m_cultural/" + BOUNDARIES, "efc59726337323058f9446210adc96673179cd344e053666ee3d28cb58ba2b05"),
}
SHARED = {"facebook.com", "instagram.com", "x.com", "twitter.com", "youtube.com",
          "wordpress.com", "blogspot.com", "substack.com", "msn.com", "yahoo.com", "google.com"}


def source_files(cache):
    cache.mkdir(parents=True, exist_ok=True)
    for name, (url, expected) in INPUTS.items():
        path = cache / name
        if path.exists():
            contents = path.read_bytes()
        else:
            with urlopen(url, timeout=90) as response:
                contents = response.read(20_000_001)
        if hashlib.sha256(contents).hexdigest() != expected:
            raise ValueError(f"Unexpected version of {name}")
        if not path.exists():
            path.write_bytes(contents)


def root_domain(value):
    parsed = urlsplit(value if "://" in value else "https://" + value)
    host = (parsed.hostname or "").lower().removeprefix("www.")
    if (re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", host) and host not in SHARED
            and parsed.scheme in ("http", "https") and parsed.path in ("", "/") and not parsed.query):
        return host
    return ""


def region_named_in_domain(collection, host):
    # Some country collections include nearly every outlet as "National". Admit a
    # dual-listed local title only when its own hostname names its specific region.
    label = collection.rsplit(", ", 1)[0]
    decomposed = unicodedata.normalize("NFKD", label.casefold())
    simple = "".join(c for c in decomposed if not unicodedata.combining(c))
    slug = re.sub(r"[^a-z0-9]+", "", simple)
    return len(slug) >= 5 and slug in host.partition(".")[0].replace("-", "")


def local_outlets(cache):
    with (cache / "collections.csv").open() as f:
        names = {r["id"]: r["name"] for r in csv.DictReader(f)}
    collections = defaultdict(set)
    with (cache / "memberships.csv").open() as f:
        for r in csv.DictReader(f):
            collections[r["source_id"]].add(names[r["collection_id"]])
    by_host = defaultdict(set)
    with (cache / "media_sources.csv").open() as f:
        for r in csv.DictReader(f):
            host = root_domain(r["name"])
            if not host:
                continue
            # Only exact root domains with one named local collection and matching directory
            # geography. National-only, conflicting, and shared-host records disqualify the host.
            country, code = r["pub_country"], r["pub_state"]
            names_for_outlet = collections[r["id"]]
            local_names = [n for n in names_for_outlet if ", " in n and n.endswith(" - State & Local")]
            eligible = (country and country != "USA" and code and len(local_names) == 1
                        and (not any(n.endswith(" - National") for n in names_for_outlet)
                             or region_named_in_domain(local_names[0], host))
                        and root_domain(r["homepage"]) == host)
            by_host[host].add((country, code) if eligible else None)
    domains = defaultdict(list)
    for host, candidates in sorted(by_host.items()):
        if len(candidates) == 1 and None not in candidates:
            domains[next(iter(candidates))].append(host)
    return domains


def generalize(parts):
    # This is a globe-scale display layer. Preserve the main polygon even for tiny regions.
    polygons = [p for geom in parts for p in shapely.get_parts(shapely.make_valid(geom))
                if p.geom_type == "Polygon"]
    main = max(polygons, key=lambda p: p.area)
    kept = [p.simplify(0.045) for p in polygons if p == main or p.area >= 0.015]
    union = shapely.union_all(kept)
    return shapely.set_precision(union, 0.0001)


def build(cache):
    domains = local_outlets(cache)
    shapes = defaultdict(list)
    with shapefile.Reader(str(cache / BOUNDARIES)) as source:
        for item in source.iterShapeRecords(fields=["iso_3166_2", "adm0_a3", "name_en", "name"]):
            row = item.record
            key = (row.adm0_a3, row.iso_3166_2)
            if key in domains:
                shapes[key].append((shape(item.shape.__geo_interface__), row.name_en or row.name))
    features = []
    for (country, code), entries in sorted(shapes.items()):
        name = max(entries, key=lambda item: item[0].area)[1]
        geom = generalize([entry[0] for entry in entries])
        main = max(shapely.get_parts(geom), key=lambda p: p.area)
        label = main.representative_point()
        features.append({
            "type": "Feature",
            "properties": {"countryId": country, "code": code, "name": name,
                           "longitude": round(label.x, 5), "latitude": round(label.y, 5),
                           "domains": domains[country, code]},
            "geometry": json.loads(shapely.to_geojson(geom)),
        })
    return {
        "type": "FeatureCollection",
        "sources": {"outlets": "https://doi.org/10.5281/zenodo.18189311",
                    "boundaries": INPUTS[BOUNDARIES][0]},
        "description": "Media Cloud geographic collections (CC0) and Natural Earth admin-1 boundaries (public domain). Regional counts reflect articles from matched local outlets.",
        "features": features,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=ROOT / "ui/public/data/coverage-regions.json")
    args = parser.parse_args()
    source_files(args.cache_dir)
    coverage = build(args.cache_dir)
    args.output.write_text(json.dumps(coverage, separators=(",", ":"), ensure_ascii=False) + "\n")
    print(f"{len(coverage['features'])} regions written to {args.output}")
