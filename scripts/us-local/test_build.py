"""Check conservative joins without downloading a directory."""
import csv
import gzip
import io
import json
import unittest

from build import build


def csv_bytes(columns, rows):
    stream = io.StringIO(newline="")
    writer = csv.writer(stream)
    writer.writerow(columns)
    writer.writerows(rows)
    return stream.getvalue().encode()


class LocalDirectoryTests(unittest.TestCase):
    def test_requires_local_membership_and_an_agreeing_root_domain(self):
        hosts = ["good.test", "national.test", "mixed.test", "hq.test", "edition.test",
                 "platform.test", "wrongstate.test", "national-scope.test", "calocal.test"]
        sources, members, ca, ny = [], [], [], []
        for i, host in enumerate(hosts):
            state = "CA" if host == "calocal.test" else "NY"
            pattern = host + "/news/*" if host == "edition.test" else ""
            sources.append([i, host, "USA", "US-" + state, pattern, "https://www." + host])
            if host != "hq.test":
                members.append([3 if state == "CA" else 1, i])
            if host == "national.test":
                members.append([2, i])
            url = "https://" + host + ("/ny" if host == "platform.test" else "/")
            (ca if host in ("calocal.test", "wrongstate.test") else ny).append({"website": url})
            if host == "mixed.test":
                ca.append({"website": url + "ca"})
        data = {
            "media_sources.csv": csv_bytes(["id","name","pub_country","pub_state","url_search_string","homepage"], sources),
            "collections.csv": csv_bytes(["id","name"], [
                [1, "New York, United States - State & Local"], [2, "United States - National"],
                [3, "United States - State & Local"]]),
            "memberships.csv": csv_bytes(["collection_id","source_id"], members),
            "3dl.json.gz": gzip.compress(json.dumps({"NY":{"tv":ny},"CA":{"tv":ca}}).encode()),
            "yin.csv": csv_bytes(["website","state"], []),
            "expo.csv": csv_bytes(["domain","type"], [["national-scope.test","national"]]),
        }
        out = build(data)
        self.assertEqual({host: row["state"] for host, row in out.items()}, {"good.test":"NY", "calocal.test":"CA"})
        self.assertEqual(out["calocal.test"]["collectionId"], 3)
        self.assertEqual(out["good.test"]["record"], "/NY/tv/0")


if __name__ == "__main__":
    unittest.main()
