"""Read the public GDELT 2.1 archive. Cache only the small set of fields Atlas uses."""

import gzip
import html
import io
import json
import os
import re
import tempfile
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path

BASE = "https://data.gdeltproject.org/gdeltv2/"
STAMP_FORMAT = "%Y%m%d%H%M%S"
TITLE = re.compile(r"<PAGE_TITLE>(.*?)</PAGE_TITLE>", re.I)
PUB_TIME = re.compile(r"<PAGE_PRECISEPUBTIMESTAMP>(\d{14})</PAGE_PRECISEPUBTIMESTAMP>")


def get(url, limit):
    req = urllib.request.Request(
        url, headers={"User-Agent": "AtlasNewsExplorer/1.0 (rowancooper.me)"}
    )
    with urllib.request.urlopen(req, timeout=24) as response:
        raw = response.read(limit + 1)
    if len(raw) > limit:
        raise ValueError("Upstream response too large")
    return raw


def atomic_write(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        name = temp.name
        try:
            temp.write(data)
            temp.flush()
            os.fsync(temp.fileno())
            os.chmod(name, 0o644)
            temp.close()
            os.replace(name, path)
        finally:
            if os.path.exists(name):
                os.unlink(name)


def canonical_url(url):
    try:
        u = urllib.parse.urlsplit(url)
        if (
            u.scheme not in ("https", "http")
            or not u.hostname
            or u.username
            or not u.path.strip("/")
        ):
            return None
        host = u.hostname.lower().removeprefix("www.")
        args = [
            (k, v)
            for k, v in urllib.parse.parse_qsl(u.query, keep_blank_values=True)
            if not k.lower().startswith("utm_")
            and k.lower() not in {"fbclid", "gclid", "mc_cid", "mc_eid"}
        ]
        return host, urllib.parse.urlunsplit(
            (u.scheme, u.netloc.lower(), u.path, urllib.parse.urlencode(args), "")
        )
    except ValueError:
        return None


def parse_row(raw):
    row = raw.decode("utf-8", errors="replace").rstrip("\r\n").split("\t")
    if len(row) < 27 or row[2] != "1":
        return None
    address = canonical_url(row[4])
    title = TITLE.search(row[26])
    published = PUB_TIME.search(row[26])
    if not address or not title or not published:
        return None
    # The GKG batch timestamp is observation time. Only the page's own publication
    # timestamp qualifies a story for the 24-hour publication window.
    try:
        date = datetime.strptime(published[1], STAMP_FORMAT).replace(
            tzinfo=timezone.utc
        )
    except ValueError:
        return None
    title = " ".join(html.unescape(title[1]).split())
    if not 18 <= len(title) <= 260:
        return None
    return [address[0], address[1], title, date.isoformat()]


def read_batch(batch, cache, translated=False):
    stamp = batch.strftime(STAMP_FORMAT)
    suffix = ".translation" if translated else ""
    path = cache / (stamp + suffix + "-v1.json.gz")
    if path.exists():
        try:
            return json.loads(gzip.decompress(path.read_bytes()))
        except (OSError, ValueError):
            pass
    data = get(BASE + stamp + suffix + ".gkg.csv.zip", 50_000_000)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        files = archive.infolist()
        if len(files) != 1 or files[0].file_size > 220_000_000:
            raise ValueError("Unexpected GKG archive size")
        with archive.open(files[0]) as stream:
            results = [row for line in stream if (row := parse_row(line))]
    atomic_write(
        path,
        gzip.compress(
            json.dumps(results, ensure_ascii=False).encode(), compresslevel=2
        ),
    )
    return results
