import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch
from xml.etree import ElementTree

from enrich_publishers import fetch_entries, is_source_url, load_cache, refresh


class PublisherSitemapTests(unittest.TestCase):
    def test_fetches_only_publisher_https_hosts(self):
        self.assertTrue(
            is_source_url("https://feeds.press.example/new.xml", "press.example")
        )
        for url in [
            "https://notpress.example/new.xml",
            "https://press.example.evil/new.xml",
            "http://press.example/new.xml",
            "https://anything@press.example/new.xml",
            "https://press.example:12345/new.xml",
        ]:
            self.assertFalse(is_source_url(url, "press.example"))

    def test_sitemap_reports_need_exact_survey_host_and_publication_date(self):
        def entry(url, date):
            return f"<url><loc>{url}</loc><news:news><news:title>Specific news about a lunar excavation</news:title><news:publication_date>{date}</news:publication_date></news:news></url>"

        xml = ElementTree.fromstring(
            '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">'
            + entry("https://press.example/report", "2026-11-29T05:15:00Z")
            + entry("https://other.example/report", "2026-11-29T05:15:00Z")
            + entry("https://press.example/archive", "2026-11-02T05:15:00Z")
            + entry("https://press.example/undated", "2026-11-29")
            + "</urlset>"
        )
        with patch("enrich_publishers.read_xml", return_value=xml):
            rows = fetch_entries(
                "press.example",
                "https://press.example/map",
                {"press.example"},
                datetime(2026, 11, 30, tzinfo=timezone.utc),
                {},
            )
        self.assertEqual([row[1] for row in rows], ["https://press.example/report"])

    def test_failed_refresh_keeps_previous_successful_rows(self):
        now = datetime(2026, 11, 30, tzinfo=timezone.utc)
        records = [
            [
                "An actual dated article",
                "https://press.example/a",
                "2026-11-29T12:00:00Z",
            ]
        ]
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            req = (
                "press.example",
                "https://press.example/map",
                directory,
                {"press.example"},
            )
            with patch("enrich_publishers.fetch_entries", return_value=records):
                refresh(*req, now)
            with patch("enrich_publishers.fetch_entries", side_effect=TimeoutError):
                refresh(*req, datetime(2026, 11, 30, 8, tzinfo=timezone.utc))
            cache = load_cache(directory / "press.example.json.gz")
        self.assertEqual(cache["rows"], records)
        self.assertEqual(cache["ok"], now.timestamp())


if __name__ == "__main__":
    unittest.main()
