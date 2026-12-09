"""Match observed U.S. article hosts to the sourced local-outlet directory."""
import json
from collections import Counter
from urllib.parse import urlsplit

US_STATES = set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split())


def add_publisher_states(snapshot, directory_path):
    directory = json.loads(directory_path.read_text())
    outlets = directory["outlets"]
    if not outlets or any(row.get("state") not in US_STATES for row in outlets.values()):
        raise ValueError("Invalid U.S. publisher-state directory")
    totals = Counter()
    for story in snapshot["stories"]:
        for article in story["articles"]:
            article.pop("publisherState", None)
            if "USA" not in article["countryIds"]:
                continue
            # Only a listed host or its www spelling is eligible. National networks,
            # syndicated bylines and places mentioned in headlines are not geolocators.
            host = (urlsplit(article["url"]).hostname or "").lower().removeprefix("www.")
            local = outlets.get(host)
            if local:
                article["publisherState"] = local["state"]
                totals[local["state"]] += 1
    snapshot.setdefault("provenance", {})["usPublisherStates"] = {
        "directory": "us-outlet-states.json",
        "metric": "Articles published by matched local outlets, grouped by outlet state",
        "matchedArticles": sum(totals.values()),
        "representedStates": len(totals),
    }
