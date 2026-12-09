import json
import tempfile
import unittest
from pathlib import Path

from localize_us import add_publisher_states


class PublisherStatesTest(unittest.TestCase):
    def test_exact_publisher_hosts_only_and_repeatable(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "directory.json"
            path.write_text(json.dumps({"outlets": {"local.example": {"state": "HI"}}}))
            articles = [
                {"url": "https://www.local.example/a", "countryIds": ["USA"]},
                {"url": "https://sports.local.example/b", "countryIds": ["USA"]},
                {"url": "https://local.example.other/c", "countryIds": ["USA"]},
                {"url": "https://local.example/d", "countryIds": ["GBR"], "publisherState": "ME"},
                {"url": "https://wire.example/hawaii", "countryIds": ["USA"]},
            ]
            edition = {"stories": [{"articles": articles}]}
            add_publisher_states(edition, path)
            add_publisher_states(edition, path)
            self.assertEqual([a.get("publisherState") for a in articles], ["HI", None, None, None, None])
            self.assertEqual(edition["provenance"]["usPublisherStates"]["matchedArticles"], 1)
