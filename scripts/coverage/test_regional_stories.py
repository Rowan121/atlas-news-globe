import tempfile
import unittest
from pathlib import Path

from build import is_noise
from regional_stories import (
    add_country_stories,
    local_tokens,
    title_identity,
)


class RegionalStoryTests(unittest.TestCase):
    def test_sitemap_rows_form_country_stories_and_preserve_worldwide_scope(self):
        window = "2026-12-02T12:00:00Z"
        base = {
            "id": "lead",
            "title": "Investor Alice Example dies at 96",
            "articles": [
                {
                    "title": "Investor Alice Example dies at 96",
                    "url": "https://world.example/alice",
                    "publisher": "World",
                    "countryIds": ["USA"],
                    "publishedAt": window,
                }
            ],
        }
        reports = [
            ("a.mx", "Muere Alice Example a los 96 años", "murio", window),
            (
                "b.mx",
                "Alice Example y su amigo se reúnen para recordar a Ana, que falleció a los 96 años",
                "otra",
                window,
            ),
            ("b.mx", "Muere Alice Example a los 69 años", "age", window),
            (
                "c.mx",
                "¿Muere Alice Example a los 96 años? Un bulo viral",
                "hoax",
                window,
            ),
            (
                "a.mx",
                "Central energética de Jalapa inaugura planta geotérmica",
                "planta",
                window,
            ),
            (
                "b.mx",
                "Central energética de Jalapa inaugura planta geotérmica",
                "planta",
                window,
            ),
            (
                "a.mx",
                "Central energética de Jalapa inaugura planta geotérmica",
                "old",
                "2026-11-29T12:00:00Z",
            ),
            (
                "us.example",
                "Unique domestic report with no other corroboration",
                "single",
                window,
            ),
            ("unknown.example", "Una historia sin país confirmado", "unknown", window),
        ]
        source = {s: "https://" + s + "/news.xml" for s, *_ in reports}
        directory = {
            s: [("", "USA" if s == "us.example" else "MEX", s)]
            for s in source
            if s != "unknown.example"
        }
        events = [(s, t, "https://" + s + "/" + slug, p) for s, t, slug, p in reports]
        snapshot = dict(
            windowStart="2026-12-02T00:00:00Z",
            windowEnd=window,
            stories=[base],
            countries={"USA": "United States"},
            provenance={},
        )
        survey = {
            "markets": {
                "MEX": {
                    "brands": [
                        {"name": "b.mx", "domains": ["b.mx"], "weeklyReachPct": 45}
                    ]
                }
            }
        }
        with tempfile.TemporaryDirectory() as folder:
            out = add_country_stories(
                snapshot, Path(folder), events, source, directory, survey
            )
        self.assertEqual(out["additionalGlobalArticles"], 1)
        self.assertEqual(
            [a["url"] for a in base["articles"]],
            ["https://world.example/alice", "https://a.mx/murio"],
        )
        self.assertEqual(
            base["articles"][1]["evidence"]["matches"], "https://world.example/alice"
        )
        self.assertIn("MEX", snapshot["countries"])
        self.assertTrue(all(s["localOnly"] for s in snapshot["stories"][1:]))
        plant = next(
            s
            for s in snapshot["stories"]
            if s["title"].startswith("Central energética")
        )
        self.assertEqual({a["publisher"] for a in plant["articles"]}, {"a.mx", "b.mx"})
        self.assertEqual(len(plant["articles"]), 2)
        self.assertTrue(
            any(s["title"].startswith("Unique domestic") for s in snapshot["stories"])
        )
        urls = [a["url"] for story in snapshot["stories"] for a in story["articles"]]
        self.assertEqual(len(urls), len(set(urls)))
        self.assertNotIn("https://a.mx/old", urls)
        self.assertNotIn("https://unknown.example/unknown", urls)
        self.assertEqual(
            snapshot["provenance"]["countryDiscovery"]["eligibleArticles"], 7
        )

    def test_stream_link_spam_is_excluded_but_match_reports_are_kept(self):
        self.assertIsNotNone(
            is_noise("Link gratis y sin virus para ver el Toluca vs Cruz Azul")
        )
        self.assertIsNone(is_noise("Toluca empata en casa contra Cruz Azul"))
        self.assertNotEqual(
            title_identity("León no vence a Cruz Azul"),
            title_identity("León vence a Cruz Azul"),
        )

    def test_compact_script_titles_can_form_local_clusters(self):
        self.assertGreaterEqual(len(local_tokens("阿蘇山付近で大型地震が発生")), 4)


if __name__ == "__main__":
    unittest.main()
