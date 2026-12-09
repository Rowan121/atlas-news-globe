#!/usr/bin/env python3
"""Match 24-hour articles in surveyed publishers' own news sitemaps to GDELT stories."""

import argparse
import collections
import gzip
import hashlib
import io
import json
import math
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path

from build import iso, load_publishers, publisher_for, title_tokens
from gdelt import atomic_write, canonical_url
from article_charts import annotate_charts
from article_views import annotate_reported_views
from newsquest_charts import annotate_newsquest

SITEMAP = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
NEWS = "{http://www.google.com/schemas/sitemap-news/0.9}"
DOWNLOAD_LIMIT = 4_000_000
XML_LIMIT = 5_000_000
TIMEOUT = 7


def is_source_url(url, publisher):
    try:
        u = urllib.parse.urlsplit(url)
        return (
            u.scheme == "https"
            and not u.username
            and not u.password
            and u.port in (None, 443)
            and bool(u.hostname)
            and (u.hostname == publisher or u.hostname.endswith("." + publisher))
        )
    except ValueError:
        return False


class PublisherRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, publisher):
        self.publisher = publisher

    def redirect_request(self, request, fp, code, msg, headers, newurl):
        if not is_source_url(newurl, self.publisher):
            raise ValueError("Redirect outside publisher")
        return super().redirect_request(request, fp, code, msg, headers, newurl)


def read_xml(url, publisher, budget):
    if not is_source_url(url, publisher):
        raise ValueError("Sitemap outside publisher")
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "AtlasNewsExplorer/1.0 (+https://rowancooper.me/projects/atlas-news/)",
            "Accept-Encoding": "gzip",
        },
    )
    opener = urllib.request.build_opener(PublisherRedirect(publisher))
    with opener.open(req, timeout=TIMEOUT) as response:
        body = response.read(DOWNLOAD_LIMIT + 1)
        budget["bytes"] += len(body)
    if len(body) > DOWNLOAD_LIMIT:
        raise ValueError("Sitemap download exceeds cap")
    if body.startswith(b"\x1f\x8b"):
        with gzip.GzipFile(fileobj=io.BytesIO(body)) as f:
            body = f.read(XML_LIMIT + 1)
    if len(body) > XML_LIMIT or b"<!DOCTYPE" in body.upper():
        raise ValueError("Unexpected sitemap XML")
    return ET.fromstring(body)


def fetch_entries(publisher, source, book, now, budget):
    xml = read_xml(source, publisher, budget)
    if xml.tag == SITEMAP + "sitemapindex":
        children = [
            e.text
            for e in xml.findall(SITEMAP + "sitemap/" + SITEMAP + "loc")
            if e.text
            and is_source_url(e.text, publisher)
            and "video" not in e.text.lower()
        ]
        if not children:
            raise ValueError("No acceptable child sitemap")
        # The registry includes only indexes whose first non-video child was verified
        # to supply recent, dated news entries. Never crawl the archive tree.
        xml = read_xml(children[0], publisher, budget)
    if xml.tag != SITEMAP + "urlset":
        raise ValueError("Expected a news sitemap")
    rows = []
    for node in xml.iterfind(SITEMAP + "url"):
        news = node.find(NEWS + "news")
        if news is None:
            continue
        url = node.findtext(SITEMAP + "loc", "").strip()
        address = canonical_url(url)
        if not address or address[0] != publisher or address[0] not in book:
            continue
        title = " ".join(news.findtext(NEWS + "title", "").split())
        pub = news.findtext(NEWS + "publication_date", "").strip()
        try:
            date = datetime.fromisoformat(pub.replace("Z", "+00:00"))
        except ValueError:
            continue
        if (
            date.tzinfo
            and now - timedelta(hours=30) <= date <= now
            and 12 <= len(title) <= 300
        ):
            rows.append([title, address[1], iso(date.astimezone(timezone.utc))])
    return rows


def cache_path(cache, publisher):
    return cache / (publisher + ".json.gz")


def load_cache(path):
    try:
        return json.loads(gzip.decompress(path.read_bytes()))
    except (FileNotFoundError, OSError, ValueError):
        return {}


def refresh(publisher, source, cache, book, now):
    path = cache_path(cache, publisher)
    cached = load_cache(path)
    current = now.timestamp()
    # Stagger requests across refreshes. Cache failed attempts for two hours and
    # retain the previously returned articles while their publication dates qualify.
    if cached.get("retry", 0) > current:
        return cached.get("ok", 0), 0
    budget = {"bytes": 0}
    try:
        rows = fetch_entries(publisher, source, book, now, budget)
        cached = {"rows": rows, "ok": current}
        expiry_hours = (
            3 + int(hashlib.sha256(publisher.encode()).hexdigest()[:2], 16) / 128
        )
    except (OSError, ValueError, EOFError, ET.ParseError, urllib.error.URLError):
        expiry_hours = 2
    cached["retry"] = current + expiry_hours * 3600
    atomic_write(
        path,
        gzip.compress(json.dumps(cached, ensure_ascii=False).encode(), compresslevel=2),
    )
    return cached.get("ok", 0), budget["bytes"]


def rows_for_snapshot(registry, cache, book, window):
    start, end = window
    for publisher in sorted(registry):
        for title, url, published in load_cache(cache_path(cache, publisher)).get(
            "rows", []
        ):
            address = canonical_url(url)
            if (
                address
                and address[0] == publisher
                and publisher in book
                and start <= published <= end
            ):
                yield publisher, title, address[1], published


def identity(url):
    return url.split("://", 1)[1].removeprefix("www.").rstrip("/")


def enrich(snapshot, registry, cache, book, directory):
    window = (snapshot["windowStart"], snapshot["windowEnd"])
    frequencies = collections.Counter()
    count = 0
    for _, title, _, _ in rows_for_snapshot(registry, cache, book, window):
        frequencies.update(title_tokens(title))
        count += 1
    weights = {
        w: max(1, math.log((count + 1) / (n + 1))) for w, n in frequencies.items()
    }

    def weight_sum(terms):
        return sum(weights.get(w, 6) for w in terms)

    refs = []
    index = collections.defaultdict(list)
    existing = set()
    for sid, story in enumerate(snapshot["stories"]):
        unique = {}
        for article in story["articles"]:
            existing.add(identity(article["url"]))
            unique.setdefault(title_tokens(article["title"]), article["url"])
        for words, url in unique.items():
            if len(words) < 3:
                continue
            idx = len(refs)
            refs.append((sid, words, weight_sum(words), url))
            for w in words:
                index[w].append(idx)

    additions = 0
    countries = json.loads((Path(__file__).parent / "countries.json").read_text())
    for publisher, title, url, published in rows_for_snapshot(
        registry, cache, book, window
    ):
        key = identity(url)
        if key in existing:
            continue
        words = title_tokens(title)
        if len(words) < 3:
            continue
        total = weight_sum(words)
        candidates = collections.Counter(j for w in words for j in index[w])
        hits = {}
        for idx, overlap in candidates.items():
            if overlap < 3:
                continue
            sid, anchor, anchor_total, anchor_url = refs[idx]
            shared = words & anchor
            if not any(weights.get(w, 6) >= 4.5 for w in shared):
                continue
            common = weight_sum(shared)
            similarity = common / math.sqrt(total * anchor_total)
            if similarity >= 0.60 and common / min(total, anchor_total) >= 0.68:
                hits[sid] = max(hits.get(sid, (0, "")), (similarity, anchor_url))
        ranked = sorted(hits, key=hits.get, reverse=True)
        if not ranked or (
            len(ranked) > 1 and hits[ranked[0]][0] - hits[ranked[1]][0] <= 0.055
        ):
            continue
        sid = ranked[0]
        mapped = publisher_for(publisher, url, directory)
        ids = [mapped[0]] if mapped and mapped[0] in countries else []
        if ids:
            snapshot["countries"][ids[0]] = countries[ids[0]]
        snapshot["stories"][sid]["articles"].append(
            {
                "title": title,
                "url": url,
                "publishedAt": published,
                "publisher": mapped[1] if mapped else publisher,
                "countryIds": ids,
                "evidence": {
                    "kind": "publisher-news-sitemap",
                    "sitemap": registry[publisher],
                    "matches": hits[sid][1],
                },
            }
        )
        additions += 1
        existing.add(key)
    return additions, count


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--survey", type=Path, required=True)
    cli.add_argument("--cache-dir", type=Path, required=True)
    cli.add_argument("--us-directory", type=Path, help="Verified U.S. local outlet directory")
    cli.add_argument("--input", type=Path, required=True)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument("--workers", type=int, choices=(1, 2, 3, 4), default=3)
    args = cli.parse_args()
    now = datetime.now(timezone.utc)
    snapshot = json.loads(args.input.read_text())
    survey = json.loads(args.survey.read_text())
    book = {
        d for m in survey["markets"].values() for b in m["brands"] for d in b["domains"]
    }
    sourcefile = Path(__file__).parent / "news-sitemaps.json"
    registry = {
        h: u
        for h, u in json.loads(sourcefile.read_text()).items()
        if h in book and is_source_url(u, h)
    }
    cache = args.cache_dir / "publisher-sitemaps"
    cache.mkdir(parents=True, exist_ok=True)

    def collect(h):
        return refresh(h, registry[h], cache, book, now)

    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        status = list(pool.map(collect, registry))
    healthy = sum(ok >= now.timestamp() - 86400 for ok, _ in status)
    if healthy < max(5, len(registry) // 2):
        raise SystemExit(
            f"Only {healthy}/{len(registry)} usable publisher sitemaps. Prior snapshot retained."
        )
    directory = load_publishers(args.cache_dir)
    added, rows = enrich(snapshot, registry, cache, book, directory)
    snapshot["provenance"]["sitemapEnrichment"] = {
        "sources": len(registry),
        "recentSources": healthy,
        "eligibleEntries": rows,
        "addedArticles": added,
        "ranking": "Publisher news sitemaps supplement stories selected from GDELT. Survey brand joins require an exact publisher hostname.",
    }
    from regional_stories import add_country_stories
    regional = add_country_stories(
        snapshot, args.cache_dir, rows_for_snapshot(registry, cache, book, (snapshot["windowStart"], snapshot["windowEnd"])),
        registry, directory, survey,
    )
    print(f'{regional["countryStories"]} additional country stories and {regional["additionalGlobalArticles"]} additional matches to global stories.')
    if args.us_directory:
        from localize_us import add_publisher_states
        add_publisher_states(snapshot, args.us_directory)
    annotate_charts(snapshot)
    annotate_newsquest(snapshot)
    annotate_reported_views(snapshot)
    snapshot["generatedAt"] = iso(now)
    atomic_write(
        args.output,
        (
            json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n"
        ).encode(),
    )
    print(
        f"{added} additional matched reports of {rows} dated entries across {healthy}/{len(registry)} publisher feeds. Downloaded {sum(size for _, size in status):,} bytes."
    )


if __name__ == "__main__":
    main()
