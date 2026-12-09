import unittest
from unittest.mock import patch
from article_views import annotate_reported_views, counter_url, public_count


class PublisherViewCounts(unittest.TestCase):
    def test_requires_the_publishers_article_and_unambiguous_counter(self):
        url = "https://news.day.az/politics/123456.html"
        header = f'<link rel="canonical" href="{url}"></head>'
        counter = '<span class="views"><i class="fas fa-eye"></i> 658 </span>'
        self.assertEqual(public_count(url, (header + counter).encode()), 658)
        self.assertIsNone(public_count(url, (header + counter + counter.replace("658", "12")).encode()))
        self.assertIsNone(public_count(url, (header.replace("123456", "211234") + counter).encode()))

    def test_tsn_matches_the_article_header_even_when_related_stories_have_counters(self):
        url = "https://tsn.ua/ato/topic-123456.html"
        def article(href, views):
            return (f'<div data-article="id" data-url="{href}"><article><header>'
                    '<dt>Кількість переглядів</dt><dd><span class="c-entry__views">'
                    f'<i class="i-icon-eye"></i>{views}</span></dd></header></article></div>')
        page = f'<head><link rel="canonical" href="{url}"></head>'
        page += article(url + "/other", 9999) + article(url, 223)
        self.assertEqual(public_count(url, page.encode()), 223)

    def test_unian_count_is_tied_to_article_id_and_numeric(self):
        url = "https://www.unian.ua/war/a-story-13582656.html"
        endpoint = counter_url(url)
        self.assertEqual(endpoint, "https://www.unian.ua/ajax/views/13582656")
        for invalid in ['{"views":-1}', '{"views":true}', '{"views":"123 views"}', '[]']:
            self.assertIsNone(public_count(endpoint, invalid.encode()))
        self.assertIsNone(counter_url(url.replace("unian.ua", "unian.ua.example.org")))
        self.assertIsNone(counter_url(url.replace("https://", "https://visitor@")))
        self.assertIsNone(counter_url(url.replace(".ua", ".ua:444")))
        self.assertIsNone(counter_url(url.replace(".html", "/")))
        self.assertEqual(public_count(endpoint, b'{"views":0}'), 0)

    def test_same_article_is_fetched_once_and_outages_leave_counts_unknown(self):
        url = "https://www.unian.ua/war/a-story-13582656.html"
        articles = [{"url":url}, {"url":url}, {"url":"https://unmeasured.example/1"},
                    {"url":url.replace("13582656", "13999999")}]
        with patch("article_views.fetch_count", side_effect=lambda e: 0 if e.endswith("656") else None) as fetch:
            annotate_reported_views({"stories":[{"articles":articles}]})
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(articles[0]["reportedViews"], articles[1]["reportedViews"])
        self.assertEqual(articles[0]["reportedViews"]["views"], 0)
        self.assertNotIn("reportedViews", articles[2])
        self.assertNotIn("reportedViews", articles[3])
