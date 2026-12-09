"""Attach public, publisher-reported page views to the specific articles counted."""

import collections
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html import unescape
from html.parser import HTMLParser
from http.client import HTTPSConnection, HTTPException
import json
import re
from urllib.parse import unquote, urlsplit


# Match the article header's own counter. Related-story cards and comment counts
# often sit beside it. A changed or ambiguous template yields no measurement.
NUMBER = r"([0-9]+(?:[ \u00a0\u202f][0-9]{3})*)"
COUNTERS = {
    "news.day.az": r'<span class="views">\s*<i class="fas fa-eye"></i>\s*' + NUMBER + r"\s*</span>",
    "tsn.ua": r'Кількість переглядів\s*</dt>\s*<dd>\s*<span[^>]*\bc-entry__views"[^>]*>\s*<i[^>]*\bi-icon-eye\b[^>]*></i>\s*' + NUMBER + r"\s*</span>",
    "www.burgasnews.com": r'<div class="td-post-views"><i class="td-icon-views"></i><span class="td-nr-views-\d+">' + NUMBER + r"</span>",
    "vremeanoua.ro": r'<span class="meta-views meta-item\s*"><span class="tie-icon-fire" aria-hidden="true"></span>\s*' + NUMBER + r"\s*</span>",
}
UNIAN = "www.unian.ua"
PER_PUBLISHER = 8


class CanonicalArticle(HTMLParser):
    def __init__(self):
        super().__init__()
        self.url = None

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "link" and (values.get("rel") or "").lower() == "canonical":
            self.url = values.get("href")


def counter_url(article_url):
    try:
        parts = urlsplit(article_url)
        if parts.scheme != "https" or parts.port not in (None, 443) or parts.username is not None:
            return None
        if parts.hostname == UNIAN:
            match = re.search(r"-(\d{5,12})\.html$", parts.path)
            return f"https://{UNIAN}/ajax/views/{match[1]}" if match else None
        if parts.hostname in COUNTERS and parts.path.strip("/"):
            return parts._replace(query="", fragment="").geturl()
    except ValueError:
        pass
    return None


def same_article(first, second):
    def key(url):
        parts = urlsplit(url)
        return parts.hostname, unquote(parts.path).rstrip("/")
    return key(first) == key(second)


def public_count(endpoint, body):
    host = urlsplit(endpoint).hostname
    if host == UNIAN:
        data = json.loads(body)
        count = data.get("views") if isinstance(data, dict) else None
        return count if type(count) is int and 0 <= count <= 2**53 - 1 else None
    page = body.decode("utf-8", errors="replace")
    canonical = CanonicalArticle()
    canonical.feed(page.partition("</head>")[0])
    if not canonical.url or not same_article(endpoint, canonical.url):
        return None
    if host == "tsn.ua":
        # The page includes multiple related articles. Only the header of the
        # data-url matching this exact article owns its count.
        header = next((m[2] for m in re.finditer(
            r'<div\b[^>]*data-article=[^>]*data-url="([^"]+)"[^>]*>\s*<article[^>]*>\s*(<header\b.*?</header>)',
            page, re.S | re.I,
        ) if same_article(endpoint, unescape(m[1]))), None)
        if header is None:
            return None
        page = header
    matches = set(re.findall(COUNTERS[host], unescape(page), re.I))
    if len(matches) != 1:
        return None
    value = int("".join(matches.pop().split()))
    return value if value <= 2**53 - 1 else None


def fetch_count(endpoint):
    parts = urlsplit(endpoint)
    conn = HTTPSConnection(parts.hostname, timeout=4)
    try:
        conn.request("GET", parts.path, headers={"User-Agent": "AtlasNewsExplorer/1.0 (rowancooper.me)"})
        response = conn.getresponse()
        if response.status != 200:
            return None
        limit = 2048 if parts.hostname == UNIAN else 1024 * 1024
        body = response.read(limit + 1)
        if len(body) > limit:
            return None
        return public_count(endpoint, body)
    except (OSError, HTTPException, ValueError, UnicodeError):
        return None
    finally:
        conn.close()


def annotate_reported_views(snapshot):
    targets = {}
    hosts = collections.Counter()
    for story in snapshot["stories"]:
        for article in story["articles"]:
            endpoint = counter_url(article["url"])
            if endpoint is None:
                continue
            if endpoint not in targets:
                host = urlsplit(endpoint).hostname
                if hosts[host] >= PER_PUBLISHER:
                    continue
                hosts[host] += 1
                targets[endpoint] = []
            targets[endpoint].append(article)
    timestamp = datetime.now(timezone.utc).isoformat(timespec="seconds")
    with ThreadPoolExecutor(max_workers=4) as pool:
        for endpoint, views in zip(targets, pool.map(fetch_count, targets)):
            if views is not None:
                for article in targets[endpoint]:
                    article["reportedViews"] = {"views": views, "sourceUrl": endpoint, "observedAt": timestamp}
