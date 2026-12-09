import { describe, expect, it } from 'vitest';
import type { CoverageArticle } from './news-coverage';
import { indexRegions, regionalCoverage, type RegionBoundaries } from './regional-coverage';

function region(code: string, countryId: string, domains: string[]): RegionBoundaries['features'][number] {
  return {
    type: 'Feature', properties: { code, countryId, name: code, domains },
    geometry: { type: 'Polygon', coordinates: [[[0,0],[2,0],[2,2],[0,2],[0,0]]] },
  };
}

const index = indexRegions({
  type: 'FeatureCollection', features: [
    region('MX-OAX', 'MEX', ['news.mx', 'shared.mx']),
    region('MX-PUE', 'MEX', ['puebla.mx', 'shared.mx']),
    region('AU-VIC', 'AUS', ['local.au']),
    region('US-CA', 'USA', ['ignored.us']),
  ],
});

function article(host: string, publisher: string, countryId: string, path = '1'): CoverageArticle {
  return { title: 'Headline', url: `https://${host}/${path}`, publisher, countryIds: [countryId] };
}

describe('regional coverage', () => {
  it('renders only verified local reporting and aggregates its source articles', () => {
    const evidence = [
      article('WWW.News.MX', 'Oaxaca News', 'MEX'), article('news.mx', 'Oaxaca News', 'MEX', '2'),
      article('shared.mx', 'Ambiguous', 'MEX'), article('national.mx', 'National', 'MEX'),
      article('local.au', 'Wrong country', 'MEX'), article('news.mx.evil.com', 'Other host', 'MEX'),
      article('ignored.us', 'U.S. handled separately', 'USA'),
    ];
    const result = regionalCoverage(index, evidence);
    expect(result.countries).toEqual(new Set(['MEX']));
    expect(result.publishers).toEqual({ 'MX-OAX': [{ name: 'Oaxaca News', articleCount: 2 }] });
    expect(result.boundaries.features.map(f => f.properties.atlasId)).toEqual(['MX-OAX']);
    expect(result.grid[0].cells.length).toBeGreaterThan(1);
    expect(result.grid[0].cells[0].properties.parentCountryId).toBe('MEX');
    expect(regionalCoverage(index, evidence).grid[0]).toBe(result.grid[0]);
  });
  it('restores countrywide bars for a different story without a local match', () => {
    const result = regionalCoverage(index, [article('national.mx','National','MEX')]);
    expect(result.countries.size).toBe(0);
    expect(result.grid).toEqual([]);
    expect(result.boundaries.features).toEqual([]);
  });
});
