#!/usr/bin/env python3
"""Build the versioned Atlas local-newsroom registry from openly published directories."""

import argparse
import csv
import gzip
import hashlib
import io
import json
import os
import re
import tempfile
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
ZENODO = "https://zenodo.org/records/18189311/files/"
WM = "https://raw.githubusercontent.com/wm-newslab/3DLNews2/a3f86522e4d342dbe59a05ac00edd0fc5f59dd51/"
YIN = "https://raw.githubusercontent.com/yinleon/LocalNewsDataset/d97f2f86aa7da3813f6e388e637f9e7350e53178/"
EXPO = "https://raw.githubusercontent.com/ercexpo/us-news-domains/61505468f330000f15494ed302e0d1d719895b83/"
INPUTS = {
    "media_sources.csv": (ZENODO + "media_sources.csv?download=1", "4b9744c84e2293637d3c1b10b3f62338931c72e2a7b8b2dac70bab00b79fb5e9"),
    "collections.csv": (ZENODO + "geographic_collections.csv?download=1", "9fed39178c12f8843e9cd9f5ed47a8d0aca75231520461b2e351101c5de0bd32"),
    "memberships.csv": (ZENODO + "geographic_collection_to_media_source.csv?download=1", "e2595931d5956db03784ad1622918e31bd6e383a581b40e02dab1abf112634d4"),
    "3dl.json.gz": (WM + "resources/usa_2016_2024_pu5e.json.gz", "4bf5df697b69be043cacfbe2ca3ead3e3a76a0ba9a9472213404ab8cef1532e1"),
    "yin.csv": (YIN + "data/local_news_dataset_2018.csv", "92d4dcc3195f1aa69632996cc22912796baa76ca7b7406a35c441a53468bb5f5"),
    "expo.csv": (EXPO + "us-news-domains-v2.0.0.csv", "68fd1ffd3cfb62ef83a8f2ee0a27955afe240e16f85ed47f1c4837404115ae47"),
}
STATE_NAMES = dict(entry.split(":") for entry in (
    "AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|"
    "DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|"
    "IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|"
    "MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|"
    "NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|"
    "OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|"
    "SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|"
    "WV:West Virginia|WI:Wisconsin|WY:Wyoming"
).split("|"))
# Parent hosting platforms and syndicated national brands cannot identify one local newsroom.
SHARED_HOSTS = {
    "abc.com", "apnews.com", "blogspot.com", "cbsnews.com", "cnn.com", "facebook.com",
    "go.com", "google.com", "iheart.com", "instagram.com", "medium.com", "nbcnews.com",
    "npr.org", "patch.com", "substack.com", "usatoday.com", "wordpress.com", "yahoo.com",
    "youtube.com", "newspapers.com", "townnews.com", "legacy.com",
}


def input_bytes(cache, name):
    url, digest = INPUTS[name]
    path = cache / name
    if path.exists():
        data = path.read_bytes()
    else:
        request = Request(url, headers={"User-Agent": "AtlasNewsExplorer/1.0 (rowancooper.me)"})
        with urlopen(request, timeout=45) as response:
            data = response.read(10_000_001)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"Unexpected upstream bytes for {name}; check version and cache")
    if not path.exists():
        path.write_bytes(data)
    return data


def csv_rows(data):
    return csv.DictReader(io.StringIO(data.decode("utf-8-sig"), newline=""))


def website(value):
    """Return an exact canonical host and whether the record describes its root."""
    value = (value or "").strip()
    try:
        parsed = urlsplit(value if "://" in value else "https://" + value)
        host = (parsed.hostname or "").lower().removeprefix("www.")
    except ValueError:
        return "", False
    if parsed.scheme not in ("http", "https") or not re.fullmatch(r"(?:[a-z0-9-]+\.)+[a-z]{2,}", host):
        return "", False
    return host, parsed.path in ("", "/") and not parsed.query


def build(data):
    collections = {r["id"]: r["name"] for r in csv_rows(data["collections.csv"])}
    state_collection = {name + ", United States - State & Local": state for state, name in STATE_NAMES.items()}
    memberships = defaultdict(set)
    for row in csv_rows(data["memberships.csv"]):
        memberships[row["source_id"]].add(row["collection_id"])

    locations = defaultdict(set)
    evidence = {}
    def note(url, state, dataset, record):
        host, root = website(url)
        if host and state in STATE_NAMES:
            locations[host].add(state)
            if root:
                evidence.setdefault((host, state), (dataset, record))

    memory = json.loads(gzip.decompress(data["3dl.json.gz"]))
    for state, groups in memory.items():
        for group, rows in groups.items():
            for i, row in enumerate(rows):
                note(row.get("website"), state, "3dlnews2", f"/{state}/{group}/{i}")
    for i, row in enumerate(csv_rows(data["yin.csv"]), start=1):
        note(row["website"], row["state"], "yin2018", str(i))

    excluded = {r["domain"] for r in csv_rows(data["expo.csv"]) if r["type"] in {"national", "international"}}
    by_host = defaultdict(list)
    for row in csv_rows(data["media_sources.csv"]):
        host, _ = website(row["name"])
        if host:
            by_host[host].append(row)

    outlets = {}
    for host, rows in sorted(by_host.items()):
        if host in excluded or host in SHARED_HOSTS or len(locations[host]) != 1:
            continue
        state = next(iter(locations[host]))
        if (host, state) not in evidence:
            continue
        all_collections = {collections[c] for row in rows for c in memberships[row["id"]]}
        if "United States - National" in all_collections:
            continue
        if any(state_collection[c] != state for c in all_collections if c in state_collection):
            continue
        if any(r["pub_country"] not in ("", "USA") or r["pub_state"] not in ("", "US-" + state) for r in rows):
            continue
        for r in sorted(rows, key=lambda row: int(row["id"])):
            if (r["pub_state"] != "US-" + state or r["pub_country"] != "USA"
                    or r["url_search_string"] or website(r["homepage"]) != (host, True)):
                continue
            member = {collections[c]: c for c in memberships[r["id"]]}
            specific = STATE_NAMES[state] + ", United States - State & Local"
            collection = member.get(specific) or member.get("United States - State & Local")
            if not collection:
                continue
            dataset, record = evidence[host, state]
            outlets[host] = {
                "state": state, "mediaCloudSourceId": int(r["id"]),
                "collectionId": int(collection), "directory": dataset, "record": record,
            }
            break
    return outlets


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--cache-dir", type=Path, required=True)
    p.add_argument("--output", type=Path, default=ROOT / "ui/public/data/us-outlet-states.json")
    args = p.parse_args()
    args.cache_dir.mkdir(parents=True, exist_ok=True)
    outlets = build({name: input_bytes(args.cache_dir, name) for name in INPUTS})
    if {r["state"] for r in outlets.values()} != STATE_NAMES.keys():
        raise ValueError("Incomplete reconstruction of the pinned 50 states + DC edition")
    manifest = {
        "schemaVersion": 1,
        "geography": "Local newsroom publication state. Exact article host, lowercased, removing one leading www.",
        "method": "Media Cloud U.S. State & Local collection membership and US publication state, corroborated by a local newsroom directory. National, international, conflicting-state and path-only matches are excluded. A state does not measure the audience or the location of the reported event.",
        "sources": {
            "mediacloud": {"title": "Media Cloud Geographic Collections", "source": "https://doi.org/10.5281/zenodo.18189311", "license": "CC0-1.0", "records": "mediaCloudSourceId is media_sources.csv id; collectionId is the geographic_collections.csv membership."},
            "3dlnews2": {"title": "3DLNews2, Gangani Ariyarathne and Alexander C. Nwala", "url": INPUTS["3dl.json.gz"][0], "source": "https://github.com/wm-newslab/3DLNews2", "license": "MIT", "records": "record is a JSON pointer into the decompressed outlet directory."},
            "yin2018": {"title": "Local News Dataset 2018, Leon Yin", "url": INPUTS["yin.csv"][0], "source": "https://doi.org/10.5281/zenodo.1345145", "license": "MIT", "records": "record is the 1-based data row in the CSV, excluding the header."},
            "expo": {"title": "A list of over 5000 US news domains and their social media accounts, Clemm von Hohenberg et al.", "source": "https://doi.org/10.5281/zenodo.7651047", "url": INPUTS["expo.csv"][0], "use": "Only to veto national or international classifications."},
        },
        "licenseNotice": (Path(__file__).parent / "MIT-notice.txt").read_text().strip(),
        "outlets": outlets,
    }
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", dir=args.output.parent, delete=False) as tmp:
        json.dump(manifest, tmp, ensure_ascii=False, separators=(",", ":"))
        tmp.write("\n")
    os.chmod(tmp.name, 0o644)
    os.replace(tmp.name, args.output)
    print(f"{len(outlets):,} exact outlet hostnames, {len(set(r['state'] for r in outlets.values()))} jurisdictions")


if __name__ == "__main__":
    main()
