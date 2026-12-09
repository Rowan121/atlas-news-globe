import type {
  Feature,
  FeatureCollection,
  Geometry,
  Polygon,
  Position,
} from 'geojson';
import type { Country, PublisherCount } from './types';
import { countryColor } from './country-color';

export type CountryProperties = Record<string, unknown> & {
  atlasId: string;
  atlasName: string;
  atlasLongitude: number;
  atlasLatitude: number;
};
type Cell = Feature<Polygon, CountryProperties>;
export type PublisherCounts = Record<string, PublisherCount[]>;
export type CountryGrid = { country: Country; cells: Cell[] }[];

const RAD = Math.PI / 180;
const ROW_SPACING = 1.05;
const CELL_RADIUS = 0.42;

// During one latitude band, only edges crossing that band can affect the ray test.
// Indexing them once keeps grid creation quick on smaller devices and preserves polygon holes.
function polygonContains(polygon: Position[][]) {
  const bands = new Map<number, [number, number, number, number][]>();
  for (const ring of polygon) {
    for (let i = 1; i < ring.length; i++) {
      const [ax, ay] = ring[i - 1];
      const [bx, by] = ring[i];
      if (ay === by) continue;
      for (
        let band = Math.floor(Math.min(ay, by));
        band <= Math.floor(Math.max(ay, by));
        band++
      ) {
        if (!bands.has(band)) bands.set(band, []);
        bands.get(band)!.push([ax, ay, bx, by]);
      }
    }
  }
  return (x: number, y: number) => {
    let inside = false;
    for (const [ax, ay, bx, by] of bands.get(Math.floor(y)) ?? []) {
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax)
        inside = !inside;
    }
    return inside;
  };
}

// These hexagons form a country-level cartographic texture. Their centers aren't observations.
function cellAt(
  x: number,
  y: number,
  contains: (x: number, y: number) => boolean,
  properties: CountryProperties,
  cellRadius: number,
): Cell | undefined {
  if (!contains(x, y)) return;
  const longitudeScale = 1 / Math.max(0.12, Math.cos(y * RAD));
  // Shrink coastal cells so adjacent countries never borrow one another's tallies.
  for (const radius of [cellRadius, cellRadius * 0.56, cellRadius * 0.28]) {
    const ring = Array.from({ length: 6 }, (_, i) => {
      const angle = (i * Math.PI) / 3;
      return [
        x + radius * Math.cos(angle) * longitudeScale,
        y + radius * Math.sin(angle),
      ];
    });
    if (ring.every(([lng, lat]) => contains(lng, lat))) {
      ring.push([...ring[0]]);
      return {
        type: 'Feature',
        properties,
        geometry: { type: 'Polygon', coordinates: [ring] },
      };
    }
  }
}

export function buildCountryGrid(
  collection: FeatureCollection<Geometry, CountryProperties>,
  spacing = ROW_SPACING,
): CountryGrid {
  const cellRadius = CELL_RADIUS * spacing / ROW_SPACING;
  return collection.features.map(({ geometry, properties }) => {
    const country: Country = {
      id: properties.atlasId,
      name: properties.atlasName,
      coordinates: [properties.atlasLongitude, properties.atlasLatitude],
    };
    const polygons =
      geometry.type === 'Polygon'
        ? [geometry.coordinates]
        : geometry.type === 'MultiPolygon'
          ? geometry.coordinates
          : [];
    const cells: Cell[] = [];
    for (const polygon of polygons) {
      const contains = polygonContains(polygon);
      const bounds = polygon[0].reduce(
        ([w, s, e, n], [lng, lat]) => [
          Math.min(w, lng),
          Math.min(s, lat),
          Math.max(e, lng),
          Math.max(n, lat),
        ],
        [180, 90, -180, -90],
      );
      const [west, south, east, north] = bounds;
      for (
        let row = Math.ceil(Math.max(south, -85) / spacing);
        row * spacing <= Math.min(north, 85);
        row++
      ) {
        const y = row * spacing;
        const stride = (spacing * 1.08) / Math.cos(y * RAD);
        const offset = ((row % 2) * stride) / 2;
        for (
          let x = Math.ceil((west - offset) / stride) * stride + offset;
          x <= east;
          x += stride
        ) {
          const cell = cellAt(x, y, contains, properties, cellRadius);
          if (cell) cells.push(cell);
        }
      }
    }
    // Preserve the actual footprint of countries too small to hold a grid cell.
    if (!cells.length)
      for (const coordinates of polygons)
        cells.push({
          type: 'Feature',
          properties,
          geometry: { type: 'Polygon', coordinates },
        });
    return { country, cells };
  });
}

export const BAR_ANIMATION_ID = 0;

export function coverageBars(
  grid: CountryGrid,
  publishers: PublisherCounts,
  states?: { grid: CountryGrid; publishers: PublisherCounts },
): FeatureCollection<Polygon> {
  if (states && states.grid.some(row => states.publishers[row.country.id]?.length)) {
    const national = countryBars(grid.filter(row => row.country.id !== 'USA'), publishers);
    const local = countryBars(states.grid, states.publishers, 'USA');
    national.features.push(...local.features);
    return national;
  }
  return countryBars(grid, publishers);
}

function countryBars(grid: CountryGrid, publishers: PublisherCounts, parentId?: string): FeatureCollection<Polygon> {
  return {
    type: 'FeatureCollection',
    features: grid.flatMap(({ country, cells }) => {
      const outletCount = publishers[country.id]?.length ?? 0;
      if (!outletCount) return [];
      const weeklyReach = Math.max(
        ...publishers[country.id].map((p) => p.weeklyReachPct ?? 0),
      );
      const articleCount = publishers[country.id].reduce((sum, it) => sum + it.articleCount, 0);
      const color = countryColor(parentId ?? String(cells[0]?.properties.parentCountryId ?? country.id));
      return cells.map((cell) => ({
        ...cell,
        // The cells share one animated height multiplier. A new frame updates
        // feature state without sending geometry back through the tile worker.
        id: BAR_ANIMATION_ID,
        properties: { ...cell.properties, countryColor: color, outletCount, weeklyReach, articleCount },
      }));
    }),
  };
}

export function initialCoverageCenter(
  grid: CountryGrid,
  publishers: PublisherCounts,
): [number, number] {
  const covered = grid
    .map(({ country }) => ({
      ...country,
      count: publishers[country.id]?.length || 0,
    }))
    .filter((country) => country.count);
  if (!covered.length) return [12, 25];
  // Prefer a view with several well-covered regions visible on the same hemisphere.
  const score = (coordinates: [number, number]) =>
    covered.reduce((sum, other) => {
      const [lon, lat] = coordinates;
      const [lng, phi] = other.coordinates;
      const cosine =
        Math.sin(lat * RAD) * Math.sin(phi * RAD) +
        Math.cos(lat * RAD) * Math.cos(phi * RAD) * Math.cos((lng - lon) * RAD);
      return sum + other.count * Math.max(0, cosine) ** 2;
    }, 0);
  let best = covered[0].coordinates,
    bestScore = score(best);
  for (const { coordinates } of covered.slice(1)) {
    const value = score(coordinates);
    if (value > bestScore) {
      best = coordinates;
      bestScore = value;
    }
  }
  return [best[0], Math.max(-48, Math.min(48, best[1]))];
}
