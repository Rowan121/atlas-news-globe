import type { Feature, FeatureCollection, MultiPolygon, Polygon } from 'geojson';
import { rankPublishers, type CoverageArticle } from './news-coverage';
import { buildCountryGrid, type CountryGrid, type CountryProperties, type PublisherCounts } from './coverage-bars';

type RegionProperties = { code: string; name: string; countryId: string; domains: string[] };
export type RegionBoundaries = FeatureCollection<Polygon | MultiPolygon, RegionProperties>;
type RegionFeature = Feature<Polygon | MultiPolygon, CountryProperties>;

export function indexRegions(boundaries: RegionBoundaries) {
  const features = new Map<string, RegionFeature>();
  const hosts = new Map<string, string | null>();
  for (const { geometry, properties } of boundaries.features) {
    if (!properties?.domains?.length || !properties.code || !properties.name ||
        !/^[A-Z]{3}$/.test(properties.countryId) || properties.countryId === 'USA' ||
        !geometry || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) continue;
    const { code, name, countryId, domains } = properties;
    features.set(code, {
      type: 'Feature', geometry, properties: {
        atlasId: code, atlasName: name, regionCode: code, parentCountryId: countryId,
        atlasLongitude: 0, atlasLatitude: 0,
      },
    });
    for (const value of domains) {
      const host = value.toLowerCase().replace(/^www\./, '');
      // A shared/national publisher cannot establish a single regional location.
      if (host) hosts.set(host, hosts.has(host) && hosts.get(host) !== code ? null : code);
    }
  }
  return { hosts, features, grids: new Map<string, CountryGrid[number]>() };
}

export type RegionIndex = ReturnType<typeof indexRegions>;

export function regionalCoverage(index: RegionIndex, articles: CoverageArticle[]) {
  const groups = new Map<string, Map<string, number>>();
  for (const article of articles) {
    let host;
    try {
      host = new URL(article.url).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      continue;
    }
    const code = index.hosts.get(host);
    if (!code) continue;
    const countryId = index.features.get(code)?.properties.parentCountryId as string;
    if (!article.countryIds.includes(countryId)) continue;
    const counts = groups.get(code) ?? new Map<string, number>();
    counts.set(article.publisher, (counts.get(article.publisher) ?? 0) + 1);
    groups.set(code, counts);
  }

  const regions: RegionFeature[] = [];
  const grid: CountryGrid = [];
  const countries = new Set<string>();
  const publishers: PublisherCounts = {};
  for (const [code, counts] of groups) {
    const feature = index.features.get(code)!;
    let row = index.grids.get(code);
    if (!row) {
      [row] = buildCountryGrid({ type: 'FeatureCollection', features: [feature] }, 0.65);
      index.grids.set(code, row);
    }
    grid.push(row);
    regions.push(feature);
    countries.add(feature.properties.parentCountryId as string);
    publishers[code] = rankPublishers(Array.from(counts, ([name, articleCount]) => ({ name, articleCount })));
  }
  return { countries, publishers, grid, boundaries: { type: 'FeatureCollection' as const, features: regions } };
}
