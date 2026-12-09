"""Match edition articles to the 'Most read' chart on their UK publisher's own site."""

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from http.client import HTTPException
from pathlib import Path
from urllib.parse import urlsplit

from article_charts import load_chart


def article_key(url):
    info = urlsplit(url)
    return info.hostname, info.path.rstrip("/")


def read_ranks(content, host):
    chart = json.loads(content)
    most_read = chart["html"]["Most read"]
    if chart["panelName"] != "MostPopularDataPanel" or most_read["id"] != "mostread":
        return {}
    ranks = {}
    for rank, entry in enumerate(most_read["data"], 1):
        if not isinstance(entry, dict) or not isinstance(entry.get("uri"), str):
            continue
        article_host, path = article_key(entry["uri"])
        if article_host == host and path:
            ranks.setdefault(path, rank)
    return ranks


def annotate_newsquest(snapshot, fetch=load_chart):
    # The allowlist consists of publisher hosts with a verified public chart.
    hosts = set(Path(__file__).with_name("newsquest-chart-hosts.txt").read_text().splitlines())
    by_host = {}
    for story in snapshot["stories"]:
        for article in story["articles"]:
            host, path = article_key(article["url"])
            if host in hosts and "GBR" in article["countryIds"]:
                by_host.setdefault(host, {}).setdefault(path, []).append(article)

    def collect(host):
        source = f"https://{host}/api/most-popular/"
        try:
            ranks = read_ranks(fetch(source), host)
        except (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError):
            return
        observed = datetime.now(timezone.utc).isoformat(timespec="seconds")
        for path, rank in ranks.items():
            for article in by_host[host].get(path, []):
                article.setdefault("chartRanks", {})["GBR"] = {
                    "rank": rank, "label": "UK publisher’s most-read chart",
                    "sourceUrl": source, "observedAt": observed,
                }

    with ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(collect, by_host))
