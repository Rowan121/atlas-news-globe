"""Discover country stories in the same 24-hour archive, including local-language headlines."""

import gzip
import hashlib
import json
import re
import sqlite3
import tempfile
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlsplit

from build import build_stories, fold, is_noise, publisher_for, title_tokens

# Drop frequent function words before asking whether two headlines describe the same event.
LOCAL_STOP = frozenset(
    """
al algo ante bajo con contra cual cuando como del desde donde el ella entre era esta este estos fueron ha hasta hay la las le les lo los mas muy ni para pero por porque que quien se sin sobre son su sus tras una uno unos
ao aos ate com da das de do dos ela ele em essa esse esta este foi na nas no nos num numa os ou pela pelas pelo pelos por seu sua suas tem uma
au aux avec ce ces cet cette chez dans de des du en est et la le les leur mais par pas pour que qui son sur un une
af att av den det en ett for fran har hur med mot och pa som till
am an auf aus bei das dem den der des die ein eine einer es fur im in ist mit nach sich und vom von vor zum zur
aan als bij dit een het met van voor zijn
""".split()
)


COMPACT_SCRIPT = re.compile(
    r"[\u3040-\u30ff\u3400-\u9fff]{2,}|[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff]{3,}"
)


def local_tokens(title):
    # Several writing systems do not require spaces between words.
    # Character sequences preserve overlap without treating an entire sentence as a token.
    runs = COMPACT_SCRIPT.findall(title)
    if not runs:
        return title_tokens(title) - LOCAL_STOP
    tokens = set(title_tokens(COMPACT_SCRIPT.sub(" ", title)) - LOCAL_STOP)
    for run in runs:
        width = min(3 if ord(run[0]) >= 0x3040 else 5, len(run))
        tokens.update(run[i : i + width] for i in range(len(run) - width + 1))
    return frozenset(tokens)


def title_identity(title):
    # Preserve word order, numbers and negation for across-market deduplication.
    main = re.split(r"\s[|»]\s", title, maxsplit=1)[0]
    return " ".join(re.findall(r"[^\W_]+", fold(main)))


def identity(url):
    return url.split("://", 1)[1].removeprefix("www.").rstrip("/")


# A tightly bound subject, event and exact age can establish the same story even
# when its publisher's headline is in another language. Other events use normal
# lexical clustering; a person mentioned in a related column is insufficient.
NAME_AND_AGE = re.compile(
    r"\b([A-Z][^\W\d_]+(?:[-’'][^\W\d_]+)?)\s+([A-Z][^\W\d_]+(?:[-’'][^\W\d_]+)?)"
    r"\s*,?\s+(?i:dies|died|dead)\s+(?i:at(?: the age of| age)?|aged)\s+(\d{1,3})\b"
)
UNCERTAIN = re.compile(
    r"\?|\b(?:hoax|rumou?r|fake|false|falso|falsa|mentira|desmiente|boato|rumeur|gerucht|rykte)\b"
)


def death_signatures(stories):
    signatures = {}
    for index, story in enumerate(stories):
        # Require an explicit event in the editorial anchor itself.
        match = NAME_AND_AGE.search(story["title"])
        if not match:
            continue
        name = fold(" ".join(match.groups()[:2]))
        age = match[3]
        key = (name, age)
        if key in signatures:
            signatures[key] = None
            continue
        n, a = re.escape(name), re.escape(age)
        # A short appositive is allowed in verb-first Spanish and Portuguese.
        # It must close with a comma before the age, not introduce another action.
        appositive = r"(?:, [\w-]+(?: [\w-]+){0,7},)?"
        patterns = [
            rf"\b{n}\s+(?:dies|died|dead)\s+(?:at(?: the age of| age)?|aged)\s+{a}\b",
            rf"\b(?:muere|murio|fallece|fallecio|morre|morreu|morreu o) {n}{appositive},? (?:a los|aos) {a} (?:anos|anos de idade)\b",
            rf"\b{n},? (?:muere|murio|fallece|fallecio|morre|morreu) (?:a los|aos) {a} anos\b",
            rf"\b{n} (?:est mort|est decede|meurt) a (?:l['’]age de )?{a} ans\b",
            rf"\b{n} (?:stirbt|starb) (?:im alter von|mit) {a} jahren\b",
            rf"\b{n} ist (?:im alter von|mit) {a} jahren (?:gestorben|tot)\b",
            rf"\b{n} (?:ar dod|har dott)\s*[,–—-]?\s*(?:blev )?{a} ar\b",
            rf"\b{n} (?:e morto|muore) a {a} anni\b",
        ]
        anchor = next(
            (
                a["url"]
                for a in story["articles"]
                if a["title"].startswith(story["title"])
            ),
            None,
        )
        if anchor:
            signatures[key] = (index, re.compile("|".join(patterns)), anchor)
    return [(name, entry) for (name, _), entry in signatures.items() if entry]


def archive_rows(cache, start, end):
    first, last = (
        t[:19].replace("-", "").replace(":", "").replace("T", "") for t in (start, end)
    )
    for path in sorted(cache.glob("??????????????*-v1.json.gz")):
        stamp = path.name[:14]
        if not first <= stamp <= last or (
            ".translation" in path.name and stamp[10:12] != "00"
        ):
            continue
        try:
            rows = json.loads(gzip.decompress(path.read_bytes()))
        except (OSError, ValueError, EOFError):
            continue
        for host, url, title, pub in rows:
            published = pub.replace("+00:00", "Z")
            if start <= published <= end:
                yield host, title, url, published, None


def regional_inputs(db, snapshot, cache, sitemap_rows, registry, directory, countries):
    start, end = snapshot["windowStart"], snapshot["windowEnd"]
    db.execute(
        "CREATE TABLE reports (key TEXT PRIMARY KEY, country TEXT, publisher TEXT, title TEXT, url TEXT, published TEXT, sitemap TEXT)"
    )

    def insert(rows):
        for host, title, url, published, sitemap in rows:
            mapped = publisher_for(host, url, directory)
            if (
                not mapped
                or mapped[0] not in countries
                or not start <= published <= end
            ):
                continue
            yield identity(url), *mapped, title, url, published, sitemap

    statement = "INSERT OR REPLACE INTO reports VALUES (?,?,?,?,?,?,?)"
    db.executemany(statement, insert(archive_rows(cache, start, end)))
    db.executemany(
        statement, insert((h, t, u, p, registry[h]) for h, t, u, p in sitemap_rows)
    )
    db.execute("CREATE INDEX by_country ON reports(country, published DESC)")


def _append_local_stories(snapshot, db, countries, survey):
    signatures = death_signatures(snapshot["stories"])
    claimed = {identity(a["url"]) for s in snapshot["stories"] for a in s["articles"]}
    global_titles = defaultdict(set)
    for sid, story in enumerate(snapshot["stories"]):
        for article in story["articles"]:
            if len(local_tokens(article["title"])) >= 5:
                global_titles[title_identity(article["title"])].add(sid)
    local_titles = {}
    joined = 0
    local_rows = 0
    for (country,) in db.execute(
        "SELECT DISTINCT country FROM reports ORDER BY country"
    ):
        market = survey.get("markets", {}).get(country, {})
        reaches = {
            host: b["weeklyReachPct"]
            for b in market.get("brands", [])
            for host in b["domains"]
        }
        local = []
        for key, publisher, title, url, published, sitemap in db.execute(
            "SELECT key,publisher,title,url,published,sitemap FROM reports WHERE country=? ORDER BY published DESC,key LIMIT 20000",
            (country,),
        ):
            if key in claimed:
                continue
            article = dict(
                title=title,
                publisher=publisher,
                url=url,
                publishedAt=published,
                countryIds=[country],
            )
            if sitemap:
                article["evidence"] = {
                    "kind": "publisher-news-sitemap",
                    "sitemap": sitemap,
                }
            exact = global_titles.get(title_identity(title), set())
            sid = next(iter(exact)) if len(exact) == 1 else None
            if sid is None and signatures:
                folded = fold(title)
                if not UNCERTAIN.search(folded):
                    hits = [
                        (i, anchor)
                        for name, (i, pattern, anchor) in signatures
                        if name in folded and pattern.search(folded)
                    ]
                    if len(hits) == 1:
                        sid, anchor = hits[0]
                        article["evidence"] = {
                            **article.get("evidence", {"kind": "gdelt"}),
                            "matchMethod": "named-death-and-age",
                            "matches": anchor,
                        }
            if sid is not None:
                snapshot["stories"][sid]["articles"].append(article)
                snapshot["countries"][country] = countries[country]
                joined += 1
                claimed.add(key)
            elif not is_noise(title) and len(local_tokens(title)) >= 4:
                local.append(article)

        if not local:
            continue
        # Rank corroborated stories by independent local outlet count. Global
        # clusters have already claimed their source URLs and remain first.
        clusters = build_stories(
            local,
            {a["url"] for a in local},
            limit=10,
            min_countries=1,
            min_publishers=2,
            tokenize=local_tokens,
        )
        taken = {a["url"] for c in clusters for a in c["articles"]}
        used_titles = {
            local_tokens(a["title"]) for c in clusters for a in c["articles"]
        }
        represented = set()

        # When corroboration is scarce, include up to three individual reports.
        # The UI displays the actual single outlet and article count.
        def priority(article):
            host = (urlsplit(article["url"]).hostname or "").removeprefix("www.")
            return reaches.get(host, 0), article["publishedAt"], article["url"]

        remaining = sorted(
            (a for a in local if a["url"] not in taken), key=priority, reverse=True
        )
        single_limit = min(3, 10 - len(clusters))
        for article in remaining:
            if single_limit <= 0:
                break
            words = local_tokens(article["title"])
            if article["publisher"] in represented or words in used_titles:
                continue
            uid = hashlib.sha256(article["url"].encode()).hexdigest()[:16]
            clusters.append(
                {"id": uid, "title": article["title"], "articles": [article]}
            )
            represented.add(article["publisher"])
            used_titles.add(words)
            single_limit -= 1
        for story in clusters:
            headline = title_identity(story["title"])
            existing = local_titles.get(headline)
            if existing:
                existing["articles"].extend(story["articles"])
            else:
                story["id"] = "regional-" + country + "-" + story["id"]
                story["localOnly"] = True
                local_titles[headline] = story
                snapshot["stories"].append(story)
            local_rows += len(story["articles"])
            snapshot["countries"][country] = countries[country]
    return {
        "countryStories": len(local_titles),
        "countryStoryArticles": local_rows,
        "additionalGlobalArticles": joined,
    }


def add_country_stories(snapshot, cache, sitemap_rows, registry, directory, survey):
    countries = json.loads((Path(__file__).parent / "countries.json").read_text())
    # Spool on disk so the hourly service never holds every country's full
    # collection of scraped and syndicated headlines in memory at once.
    with tempfile.TemporaryDirectory(dir=cache) as temp:
        db = sqlite3.connect(str(Path(temp) / "reports.sqlite"))
        try:
            regional_inputs(
                db, snapshot, cache, sitemap_rows, registry, directory, countries
            )
            count = db.execute("SELECT COUNT(*) FROM reports").fetchone()[0]
            result = _append_local_stories(snapshot, db, countries, survey)
        finally:
            db.close()
    snapshot["provenance"]["countryDiscovery"] = {
        **result,
        "eligibleArticles": count,
        "selection": "Up to ten stories per publisher country from the same 24-hour window. Local headline agreement across multiple outlets is preferred; at most three individual reports fill sparse markets.",
    }
    return result
