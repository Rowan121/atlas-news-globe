# Atlas data

## Coverage and geography

- Atlas groups recent articles from GDELT and publisher news sitemaps, and links to the original reporting. Publisher charts supply article rankings, and some publishers report page views. Article counts measure how much coverage Atlas found. [GDELT data](https://www.gdeltproject.org/data.html)
- Atlas uses Media Cloud’s Geographic Collections to match publishers with countries. The U.S. outlet registry also draws on 3DLNews2 and Leon Yin’s local-news directory. [Media Cloud dataset, CC0](https://doi.org/10.5281/zenodo.18189311) · [3DLNews2](https://github.com/wm-newslab/3DLNews2) · [Local News Dataset](https://doi.org/10.5281/zenodo.1345145) · [MIT notice](../scripts/us-local/MIT-notice.txt)
- The globe uses Natural Earth’s public-domain country boundaries and U.S. Census Bureau cartographic boundaries for states. [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/) · [U.S. Census Bureau](https://www.census.gov/geographies/mapping-files/time-series/geo/cartographic-boundary.html)
- Atlas derived its country palettes from Panayiotis Lipiridis’s flag-icons v7.5.0. Four territory palettes (AC, CQ, EA and TA) use colors extracted from Twemoji v16.0.1 artwork by Twitter and other contributors, licensed under CC BY 4.0. [flag-icons](https://github.com/lipis/flag-icons/tree/v7.5.0) · [MIT license](flag-icons-LICENSE.txt) · [Twemoji artwork](https://github.com/jdecked/twemoji/tree/v16.0.1/assets/svg) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

## Audience estimates

Atlas filters the 2026 Reuters Institute Digital News Report’s weekly online brand-use figures and adds publisher domains. Where a country has a documented online adult population estimate, Atlas can estimate how many people use a publisher in a week. That figure covers the publisher’s whole output. Readers may use several outlets. Each market in `brand-reach.json` links to its survey chart. [Reuters Institute for the Study of Journalism, University of Oxford](https://ora.ox.ac.uk/objects/uuid%3Abdec3e82-9aee-4301-9556-9d908881c74a) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) · [Population sources and calculations](../ui/src/explorer/audience-bases.json)

## Collect a local edition

Run `npm run data` in `ui` first to download the survey, outlet registry and map files. From the repository root, run the collector with Python 3 and network access.

```sh
mkdir -p .cache/atlas ui/public/data
python3 scripts/coverage/build.py \
  --workers 1 --cache-dir .cache/atlas --output .cache/atlas/base.json
python3 scripts/coverage/enrich_publishers.py \
  --cache-dir .cache/atlas --input .cache/atlas/base.json \
  --survey ui/public/data/brand-reach.json \
  --us-directory ui/public/data/us-outlet-states.json \
  --output ui/public/data/coverage.json
```

The first command using Python collects the rolling GDELT window. The second adds publisher sitemap articles, geographic matches and available popularity evidence. Keep the cache between runs. The explorer reads the resulting `coverage.json`.

Optional English headline translations use a local CTranslate2 model, SentencePiece, fastText and py3langid. The explorer can display original headlines directly.
