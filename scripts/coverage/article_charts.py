"""Attach exact URL matches from public, first-party most-read charts."""
import json
from http.client import HTTPException
import logging
import urllib.request
from datetime import datetime, timezone
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

BBC = 'https://www.bbc.co.uk/news'
GUARDIAN = 'https://api.nextgen.guardianapps.co.uk/most-read-geo.json?dcr=true'


class BBCChart(HTMLParser):
    def __init__(self):
        super().__init__()
        self.heading_seen = False
        self.in_list = False
        self.urls = []

    def handle_starttag(self, tag, attributes):
        attrs = dict(attributes)
        if tag == 'h2':
            self.heading_seen = attrs.get('id') == 'mostRead-label'
        if tag == 'ol' and self.heading_seen:
            self.in_list = True
            self.heading_seen = False
        if tag == 'a' and self.in_list:
            url = urljoin(BBC, attrs.get('href') or '')
            host, path = article_key(url)
            if host == 'bbc.co.uk' and path.startswith('/news/') and url not in self.urls:
                self.urls.append(url)

    def handle_endtag(self, tag):
        if tag == 'ol':
            self.in_list = False


def article_key(url):
    parsed = urlsplit(url)
    host = (parsed.hostname or '').lower().removeprefix('www.')
    if host == 'bbc.com':
        host = 'bbc.co.uk'
    # Only applied to these publishers, whose article identity lives in the path.
    return host, parsed.path.rstrip('/')


def load_chart(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Atlas-news-coverage/1.0'})
    with urllib.request.urlopen(req, timeout=7) as res:
        return res.read(3_000_000).decode('utf-8')


def annotate_charts(snapshot, fetch=load_chart):
    articles = {}
    for story in snapshot['stories']:
        for article in story['articles']:
            key = article_key(article['url'])
            if key[0] in ('bbc.co.uk', 'theguardian.com'):
                articles.setdefault(key, []).append(article)

    def attach(urls, host, country, label, source):
        # Refreshing an already enriched edition must also remove former entries
        # that have fallen out of this particular publisher chart.
        for key, matches in articles.items():
            if key[0] == host:
                for article in matches:
                    prior = article.get('chartRanks', {})
                    if prior.get(country, {}).get('sourceUrl') == source:
                        del prior[country]
                        if not prior:
                            article.pop('chartRanks', None)
        observed = datetime.now(timezone.utc).isoformat(timespec='seconds')
        for rank, url in enumerate(urls, 1):
            key = article_key(url)
            if key[0] != host:
                continue
            for article in articles.get(key, []):
                article.setdefault('chartRanks', {})[country] = {
                    'rank': rank, 'label': label, 'sourceUrl': source, 'observedAt': observed,
                }

    hosts = {key[0] for key in articles}
    if 'bbc.co.uk' in hosts:
        try:
            # Verify that the response explicitly labels the embedded chart as the UK edition.
            text = fetch(BBC)
            chart = BBCChart()
            chart.feed(text)
            plain = text.replace('\\"', '"')
            if chart.urls and '"edition":"uk","promoType":"rank","sectionHeader":"Most read"' in plain:
                attach(chart.urls, 'bbc.co.uk', 'GBR', 'BBC UK edition', BBC)
        except (OSError, HTTPException, ValueError, TypeError) as err:
            logging.warning('BBC most-read chart unavailable: %s', type(err).__name__)
    if 'theguardian.com' in hosts:
        try:
            chart = json.loads(fetch(GUARDIAN))
            # The regional chart is chosen by the publisher's server. Only use the
            # explicit country returned in its own response. ROW is not a country.
            country = {'Australia': 'AUS', 'US': 'USA', 'India': 'IND'}.get(chart.get('country'))
            urls = [trail['url'] for trail in chart['trails']]
            if country and urls and all(isinstance(url, str) for url in urls):
                attach(urls, 'theguardian.com', country, 'Guardian ' + chart['country'] + ' readers', GUARDIAN)
        except (OSError, HTTPException, ValueError, KeyError, TypeError, AttributeError) as err:
            logging.warning('Guardian most-read chart unavailable: %s', type(err).__name__)
