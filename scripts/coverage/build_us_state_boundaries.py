"""Convert the Census small-scale 2025 state KML into the globe's WGS84 polygons."""

import io
import json
from pathlib import Path
from urllib.request import urlopen
import xml.etree.ElementTree as ET
import zipfile

SOURCE = "https://www2.census.gov/geo/tiger/GENZ2025/kml/cb_2025_us_state_20m.zip"
OUTPUT = Path(__file__).resolve().parents[2] / "ui/public/data/us-states.geojson"
K = "{http://www.opengis.net/kml/2.2}"


def ring(boundary):
    coordinates = boundary.findtext(f"{K}LinearRing/{K}coordinates")
    return [[round(float(n), 4) for n in pair.split(",")[:2]] for pair in coordinates.split()]


def convert(kml):
    states = []
    for place in ET.fromstring(kml).iter(f"{K}Placemark"):
        attributes = {x.get("name"): x.text for x in place.iter(f"{K}SimpleData")}
        if int(attributes["STATEFP"]) > 56:
            continue  # Territories have their own coverage geographies in Atlas.
        polygons = []
        for polygon in place.iter(f"{K}Polygon"):
            outer = polygon.find(f"{K}outerBoundaryIs")
            holes = polygon.findall(f"{K}innerBoundaryIs")
            polygons.append([ring(outer), *[ring(hole) for hole in holes]])
        states.append({
            "type": "Feature",
            "properties": {"code": attributes["STUSPS"], "name": attributes["NAME"]},
            "geometry": {"type": "MultiPolygon", "coordinates": polygons},
        })
    if len({s["properties"]["code"] for s in states}) != 51:
        raise ValueError("Expected all fifty states and the District of Columbia")
    return {
        "type": "FeatureCollection",
        "source": SOURCE,
        "description": "US Census Bureau 2025 cartographic state boundaries, 1:20 million.",
        "features": sorted(states, key=lambda s: s["properties"]["code"]),
    }


if __name__ == "__main__":
    with urlopen(SOURCE, timeout=25) as response:
        with zipfile.ZipFile(io.BytesIO(response.read())) as archive:
            collection = convert(archive.read("cb_2025_us_state_20m.kml"))
    OUTPUT.write_text(json.dumps(collection, separators=(",", ":")) + "\n")
