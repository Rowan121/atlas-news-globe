# Atlas News Globe

Atlas is an interactive globe for exploring how the same news story ranks in different countries. Pick a headline to see where it’s covered, or click a country to see its top stories.

**[Open the live globe →](https://rowancooper.me/projects/atlas-news/)**

![A story’s country rankings with the United States highlighted on the globe](docs/atlas-globe.png)

Open a story’s country list and hover over a place to turn the globe toward it. Click **See sources** next to any country to browse its publishers and read the original articles. On touchscreens the buttons are always visible.

## What the rankings mean

Atlas refreshes hourly. A story enters the explorer when its coverage maps to at least two countries. The global list favors stories covered across more countries and outlets. Country rankings combine article counts with surveyed publisher reach where available. The globe starts in gray. Select a country to see local coverage, with deeper shading where local outlets published more articles about the story. These rankings estimate local interest. Publisher reach estimates cover the outlet’s entire weekly audience. Where publishers publish a most-read chart or a view count, the sources panel links to the evidence.

## Run locally

With Node.js 22.12 or later installed, run these commands.

```sh
git clone https://github.com/Rowan121/atlas-news-globe.git
cd atlas-news-globe/ui
npm ci
npm run data
npm run dev
```

Open the local URL printed by Vite. The data command downloads the public edition and map files. Run it again to refresh your copy.

## Inside the project

- [Globe and story explorer](ui/src/explorer) — React, TypeScript, and MapLibre GL.
- [News collector](scripts/coverage) — clusters reports from GDELT and publisher sitemaps, then adds publisher locations and available popularity data.
- [Data and attribution](docs/data.md) — sources, audience estimates, and instructions for running the collector.

From the `ui` directory, `npm test` runs the explorer tests and `npm run build` creates a static site in `dist/`. From the repository root, run the collector tests with `python3 -m unittest discover -s scripts/coverage`.
