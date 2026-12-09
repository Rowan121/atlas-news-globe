#!/usr/bin/env python3
"""Build the public Atlas coverage snapshot; needs only Python 3.9+."""

import argparse
import csv
import fnmatch
import hashlib
import io
import json
import math
import re
import sys
import unicodedata
import urllib.parse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from pathlib import Path

from gdelt import atomic_write, get, read_batch

CATALOG = "https://zenodo.org/records/18189311/files/media_sources.csv?download=1"
CATALOG_DIGEST = "8f9ee29161ae2d009d15f7b5640d84e3"
# Public Suffix List entries present as directory keys in the checksum-pinned catalog.
# A specific edition pattern can identify an outlet under one of these suffixes.
# A bare suffix cannot identify every unrelated publisher using it.
CATALOG_PUBLIC_SUFFIXES = frozenset(
    "a2hosted.com biz.ua co.za com.ua danang.vn dreamhosters.com gliwice.pl gov.bw "
    "jpn.org ma.gov.br msk.ru publ.cv us.com yolasite.com".split()
)
STOP = set(
    """a an and are as at be been but by could did do does for from had has have he her here his how i in into is it its just live may more most new news of off on one or our over out says said she should so than that the their them these they this those to up us was watch we what when where which who why will with would you your latest breaking reports report updates update after amid before first video photos today sunday monday tuesday wednesday thursday friday saturday""".split()
)
NOISE = re.compile(
    r"(?:daily horoscope|horoscope today|wordle|crossword|zodiac|\bpress release\b|where to watch|how to watch|\bvs\.?\s.+\bodds\b|\bprice target\b|stock rating|class action alert|investigation reminder|\bSEC filing\b|market forecast)",
    re.I,
)


STREAM_PROMO = re.compile(
    r"\b(?:links?|enlaces?) (?:gratis|sin virus)\b|\b(?:links?|enlaces?) para ver .{1,70} (?:en vivo|gratis)\b"
    r"|\b(?:onde|donde) (?:ver|assistir) .{1,70} (?:ao vivo|en vivo|gratis)\b"
    r"|\b(?:diretta streaming gratis|livestream kostenlos anschauen)\b"
)


def fold(text):
    return "".join(
        ch
        for ch in unicodedata.normalize("NFKD", text.casefold())
        if not unicodedata.combining(ch)
    )


def is_noise(title):
    return NOISE.search(title) or STREAM_PROMO.search(fold(title))


def title_tokens(title):
    # Most pipes in news page titles introduce a masthead or SEO footer.
    clean = re.split(r"\s[|»]\s", title, maxsplit=1)[0]
    text = "".join(
        ch
        for ch in unicodedata.normalize("NFKD", clean.lower())
        if not unicodedata.combining(ch)
    )
    words = re.findall(r"[^\W_]+", text, re.UNICODE)
    return frozenset(
        sys.intern(w[:-1] if len(w) > 5 and w.endswith("s") and not w.endswith("ss") else w)
        for w in words
        if len(w) > 1 and w not in STOP
    )


def load_publishers(cache):
    path = cache / "media-cloud-202601.csv"
    data = path.read_bytes() if path.exists() else get(CATALOG, 4_000_000)
    if hashlib.md5(data).hexdigest() != CATALOG_DIGEST:
        raise ValueError("Media Cloud catalog checksum mismatch")
    if not path.exists():
        atomic_write(path, data)
    rows = defaultdict(list)
    for row in csv.DictReader(io.StringIO(data.decode("utf-8-sig"))):
        domain = row["name"].lower().strip().removeprefix("www.")
        if domain:
            rows[domain].append(
                (
                    row["url_search_string"]
                    .strip()
                    .removeprefix("https://")
                    .removeprefix("http://")
                    .removeprefix("www."),
                    row["pub_country"].strip(),
                    row["label"].strip() or domain,
                )
            )
    return rows


def publisher_for(domain, url, lookup):
    pieces = domain.split(".")
    address = urllib.parse.urlsplit(url)
    target = domain + address.path
    for start in range(len(pieces) - 1):
        key = ".".join(pieces[start:])
        rows = lookup.get(key, ())
        if not rows:
            continue
        matching = [r for r in rows if r[0] and fnmatch.fnmatchcase(target, r[0])]
        if key in CATALOG_PUBLIC_SUFFIXES:
            matching = [r for r in matching if r[0].split("/", 1)[0] != key]
            if not matching:
                continue
        candidates = matching or [r for r in rows if not r[0]]
        countries = {c for _, c, _ in candidates}
        if len(countries) == 1 and "" not in countries:
            # Choose the most specific matched publisher edition deterministically.
            return max(candidates, key=lambda r: (len(r[0]), r[2]))[1:]
        if candidates:
            return None
    return None


def build_stories(articles, anchor_urls, limit=48, *, min_countries=2, min_publishers=3, tokenize=title_tokens):
    grouped = defaultdict(list)
    for a in articles:
        words = tokenize(a["title"])
        if len(words) >= 4 and not is_noise(a["title"]):
            grouped[words].append(a)
    terms = list(grouped)
    if not terms:
        return []
    index = defaultdict(list)
    for i, words in enumerate(terms):
        for word in words:
            index[word].append(i)
    weight = {
        w: max(1.0, math.log((len(terms) + 1) / (1 + len(ids))))
        for w, ids in index.items()
    }
    totals = [sum(weight[w] for w in words) for words in terms]
    topical = []
    for i, words in enumerate(terms):
        if not any(a["url"] in anchor_urls for a in grouped[words]):
            continue
        # Retrieve comparable headlines by their least common words. Each accepted
        # article must independently match this anchor; links never chain transitively.
        counts = Counter()
        for w in sorted(words, key=lambda w: (len(index[w]), w))[:6]:
            if len(index[w]) <= 300:
                counts.update(index[w])
        related = {i}
        for j, num in counts.items():
            if i == j or num < 2:
                continue
            other = terms[j]
            shared = words & other
            if len(shared) < 3:
                continue
            common = sum(weight[w] for w in shared)
            score = common / math.sqrt(totals[i] * totals[j])
            if score >= 0.58 and common / min(totals[i], totals[j]) >= 0.64:
                related.add(j)
        instances = [a for j in sorted(related) for a in grouped[terms[j]]]
        countries = {a["countryIds"][0] for a in instances}
        sources = {a["publisher"] for a in instances}
        if len(countries) < min_countries or len(sources) < min_publishers:
            continue
        # Global story rank rewards distinct countries, then distinct publishers.
        rank = (len(countries), len(sources), len(instances), -i)
        topical.append((rank, i, related))
    topical.sort(key=lambda c: c[0], reverse=True)
    selected = []
    used = set()
    selected_anchors = []
    for _, i, related in topical:
        if i in used or len(related & used) > len(related) * 0.15:
            continue
        if any(
            len(terms[i] & terms[j]) >= 3
            and (
                len(terms[i] & terms[j]) >= 4
                or sum(weight[w] for w in terms[i] & terms[j])
                / min(totals[i], totals[j])
                > 0.47
            )
            for j in selected_anchors
        ):
            continue
        remaining = [a for j in sorted(related - used) for a in grouped[terms[j]]]
        if (
            len({a["countryIds"][0] for a in remaining}) < min_countries
            or len({a["publisher"] for a in remaining}) < min_publishers
        ):
            continue
        anchor = sorted(
            (a for a in grouped[terms[i]] if a["url"] in anchor_urls),
            key=lambda a: (len(a["title"]), a["title"], a["url"]),
        )[0]
        title = re.split(r"\s[|»]\s", anchor["title"], maxsplit=1)[0].strip()
        story_id = hashlib.sha256(" ".join(sorted(terms[i])).encode()).hexdigest()[:16]
        selected.append(
            {
                "id": story_id,
                "title": title,
                "articles": sorted(
                    remaining, key=lambda a: (a["publishedAt"], a["url"]), reverse=True
                ),
            }
        )
        selected_anchors.append(i)
        used.update(related)
        if len(selected) >= limit:
            break
    return sorted(
        selected,
        key=lambda s: (
            len({a["countryIds"][0] for a in s["articles"]}),
            len({a["publisher"] for a in s["articles"]}),
            len(s["articles"]),
        ),
        reverse=True,
    )


def iso(t):
    return t.isoformat(timespec="seconds").replace("+00:00", "Z")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache-dir", type=Path, required=True)
    parser.add_argument("--workers", type=int, choices=(1, 2, 3, 4), default=1)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    cache = args.cache_dir
    cache.mkdir(parents=True, exist_ok=True)
    publishers = load_publishers(cache)
    names = json.loads((Path(__file__).parent / "countries.json").read_text())
    end = datetime.now(timezone.utc).replace(microsecond=0)
    start = end - timedelta(hours=24)
    # Native GDELT batches cover 15 minutes. Reuse the hourly cache to cover the full day.
    latest = end.replace(minute=(end.minute // 15) * 15, second=0)
    stamps = [latest - timedelta(minutes=15 * n) for n in range(96)]
    translated_latest = latest.replace(minute=0)
    translated_stamps = [translated_latest - timedelta(hours=n) for n in range(24)]
    start_iso, end_iso = start.isoformat(), end.isoformat()
    articles = {}
    successful = []
    translated_success = []
    anchor_urls = set()
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        tasks = {
            pool.submit(read_batch, t, cache, translated): (t, translated)
            for translated, periods in [(False, stamps), (True, translated_stamps)]
            for t in periods
        }
        for task in as_completed(tasks):
            t, translated = tasks.pop(task)
            try:
                rows = task.result()
            except Exception as e:
                print(
                    f"Skipped GKG batch {iso(t)} ({type(e).__name__})", file=sys.stderr
                )
                continue
            (translated_success if translated else successful).append(t)
            for domain, url, title, pub in rows:
                if not start_iso <= pub <= end_iso:
                    continue
                source = publisher_for(domain, url, publishers)
                if not source or source[0] not in names:
                    continue
                country, publisher = source
                a = {
                    "title": title,
                    "url": url,
                    "publisher": publisher,
                    "publishedAt": pub.replace("+00:00", "Z"),
                    "countryIds": [country],
                }
                if not translated:
                    anchor_urls.add(url)
                key = url.split("://", 1)[1].removeprefix("www.").rstrip("/")
                if (
                    key not in articles
                    or a["publishedAt"] > articles[key]["publishedAt"]
                ):
                    articles[key] = a
    if (
        len(successful) < 64
        or len(translated_success) < 16
        or max(successful) < end - timedelta(hours=3)
    ):
        raise SystemExit(
            f"Incomplete archive window ({len(successful)}/{len(stamps)} and {len(translated_success)}/24), retaining prior snapshot"
        )
    # Clustering needs the articles, but no longer needs directory rows or URL identity keys.
    ordered = [articles[k] for k in sorted(articles)]
    del articles, publishers
    stories = build_stories(ordered, anchor_urls)
    if len(stories) < 3:
        raise SystemExit(
            f"Only {len(stories)} multi-publisher clusters, retaining prior snapshot"
        )
    used_countries = sorted(
        {a["countryIds"][0] for s in stories for a in s["articles"]}
    )
    snapshot = {
        "schemaVersion": 1,
        "generatedAt": iso(datetime.now(timezone.utc)),
        "windowStart": iso(start),
        "windowEnd": iso(end),
        "geography": "publisher-country",
        "countries": {c: names[c] for c in used_countries},
        "stories": stories,
        "provenance": {
            "articles": "https://www.gdeltproject.org/data.html",
            "publisherDirectory": "https://zenodo.org/records/18189311",
            "windowHours": 24,
            "batchIntervalMinutes": 15,
            "successfulBatches": len(successful),
            "plannedBatches": len(stamps),
            "translatedBatches": len(translated_success),
            "plannedTranslatedBatches": len(translated_stamps),
            "translatedBatchIntervalMinutes": 60,
            "earliestBatch": iso(min(successful)),
            "latestBatch": iso(max(successful)),
            "eligibleArticles": len(ordered),
            "ranking": "Number of publisher countries, then distinct publishers, then articles",
            "clustering": "Lexical agreement with one anchor headline; syndicated articles on different publisher domains may repeat",
        },
    }
    data = (
        json.dumps(snapshot, ensure_ascii=False, separators=(",", ":")) + "\n"
    ).encode()
    atomic_write(args.output, data)
    for path in cache.glob("??????????????*-v1.json.gz"):
        if path.name[:14] < (start - timedelta(hours=12)).strftime("%Y%m%d%H%M%S"):
            path.unlink(missing_ok=True)
    print(
        f"{len(stories)} stories, {len(used_countries)} countries, {len(ordered)} eligible articles, {len(successful)}/{len(stamps)} batches, {len(data)} bytes"
    )


if __name__ == "__main__":
    main()
