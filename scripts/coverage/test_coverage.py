import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from build import build_stories, main, publisher_for
from gdelt import canonical_url, parse_row


class CoverageEvidenceTests(unittest.TestCase):
    def test_country_comes_from_matching_publisher_edition(self):
        lookup = {
            "paper.example": [
                ("", "USA", "The Paper"),
                ("paper.example/canada/*", "CAN", "The Paper Canada"),
                ("paper.example/global/*", "", "Global edition"),
            ],
        }
        self.assertEqual(
            publisher_for("paper.example", "https://paper.example/canada/x", lookup),
            ("CAN", "The Paper Canada"),
        )
        self.assertIsNone(
            publisher_for("paper.example", "https://paper.example/global/x", lookup)
        )
        self.assertIsNone(
            publisher_for("notpaper.example", "https://notpaper.example/x", lookup)
        )

    def test_public_suffix_is_not_an_outlet(self):
        lookup = {
            "co.za": [("", "ZAF", "co.za")],
            "com.ua": [("paper.com.ua/*", "UKR", "Paper")],
        }
        self.assertIsNone(publisher_for("unlisted.co.za", "https://unlisted.co.za/news", lookup))
        self.assertIsNone(publisher_for("unlisted.com.ua", "https://unlisted.com.ua/news", lookup))
        self.assertEqual(publisher_for("paper.com.ua", "https://paper.com.ua/news", lookup), ("UKR", "Paper"))

    def test_batch_time_cannot_substitute_for_publication_time(self):
        fields = [""] * 27
        fields[1:5] = [
            "20261129120000",
            "1",
            "news.example",
            "https://news.example/article",
        ]
        fields[26] = (
            "<PAGE_TITLE>New observations from the lunar expedition</PAGE_TITLE>"
        )
        self.assertIsNone(parse_row("\t".join(fields).encode()))
        fields[26] += (
            "<PAGE_PRECISEPUBTIMESTAMP>20261127091500</PAGE_PRECISEPUBTIMESTAMP>"
        )
        self.assertEqual(
            parse_row("\t".join(fields).encode())[-1], "2026-11-27T09:15:00+00:00"
        )

    def test_article_identity_preserves_content_parameters(self):
        url = "https://press.example/story?id=72&utm_source=network#section"
        self.assertEqual(canonical_url(url)[1], "https://press.example/story?id=72")

    def test_unrelated_headline_does_not_join_international_story(self):
        headlines = [
            "Expedition uncovers ancient meteorite beneath Antarctic ice",
            "Expedition uncovers ancient meteorite beneath Antarctic ice",
            "Expedition uncovers ancient meteorite beneath Antarctic ice",
            "Antarctic fishing expedition reports record harvest",
        ]
        articles = [
            dict(
                title=title,
                url=f"https://outlet{i}.example/story",
                publisher=f"Outlet {i}",
                countryIds=[("USA", "CAN", "AUS", "GBR")[i]],
                publishedAt="2026-11-29T12:00:00Z",
            )
            for i, title in enumerate(headlines)
        ]
        stories = build_stories(articles, {a["url"] for a in articles})
        self.assertEqual(len(stories), 1)
        self.assertEqual(
            {a["url"] for a in stories[0]["articles"]}, {a["url"] for a in articles[:3]}
        )

    def test_partial_refresh_preserves_published_snapshot(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            output = root / "coverage.json"
            original = b'{"previous":"snapshot"}'
            output.write_bytes(original)
            # Batches returning no articles cannot replace the last usable snapshot.
            argv = ["build.py", "--cache-dir", temp, "--output", str(output)]
            with (
                patch("sys.argv", argv),
                patch("build.load_publishers", return_value={}),
                patch("build.read_batch", return_value=[]),
            ):
                with self.assertRaises(SystemExit):
                    main()
            self.assertEqual(output.read_bytes(), original)

    def test_half_hour_cache_alone_cannot_publish_a_full_resolution_edition(self):
        def half_hour_only(batch, cache, translated):
            if translated or batch.minute in (0, 30):
                return []
            raise OSError("Missing quarter-hour archive")

        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp) / "coverage.json"
            output.write_text("prior edition")
            with (
                patch("sys.argv", ["build.py", "--cache-dir", temp, "--output", str(output)]),
                patch("build.load_publishers", return_value={}),
                patch("build.read_batch", side_effect=half_hour_only),
                patch("sys.stderr"),
            ):
                with self.assertRaisesRegex(SystemExit, "48/96"):
                    main()
            self.assertEqual(output.read_text(), "prior edition")


if __name__ == "__main__":
    unittest.main()
