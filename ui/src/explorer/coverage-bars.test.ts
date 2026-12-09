import { describe, expect, it } from 'vitest';
import { buildCountryGrid, coverageBars, initialCoverageCenter } from './coverage-bars';
import type { Feature, Polygon } from 'geojson';
import { countryColor } from './country-color';

function box(id: string, lon: number, halfWidth = 4): Feature<Polygon, { atlasId: string; atlasName: string; atlasLongitude: number; atlasLatitude: number }> {
  const ring = (r: number) => [[lon-r, -r], [lon+r, -r], [lon+r, r], [lon-r, r], [lon-r, -r]];
  return { type: 'Feature', properties: { atlasId: id, atlasName: id, atlasLongitude: lon, atlasLatitude: 0 },
    geometry: { type: 'Polygon', coordinates: halfWidth < 1 ? [ring(halfWidth)] : [ring(halfWidth), ring(0.75)] } };
}

const grid = buildCountryGrid({ type: 'FeatureCollection', features: [box('AAA', 0), box('BBB', 130), box('TNY', 70, 0.08)] });
const pubs = [{ name: 'Publisher One', articleCount: 7 }, { name: 'Publisher Two', articleCount: 2 }];

describe('country coverage cells', () => {
  it('tiles the interior while leaving holes and other countries out of the observed layer', () => {
    const cells = coverageBars(grid, { AAA: pubs });
    expect(cells.features.length).toBeGreaterThan(12);
    for (const { properties, geometry } of cells.features) {
      expect(properties?.atlasId).toBe('AAA');
      for (const [x,y] of geometry.coordinates[0]) {
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThanOrEqual(4);
        expect(Math.max(Math.abs(x), Math.abs(y))).toBeGreaterThan(0.75);
      }
    }
  });
  it('shows the same actual publisher count on every cell in a covered country', () => {
    const cells = coverageBars(grid, { AAA: pubs, BBB: [] });
    expect(new Set(cells.features.map(f => f.properties?.outletCount))).toEqual(new Set([2]));
    expect(coverageBars(grid, {}).features).toHaveLength(0);
  });
  it('uses each sidebar country’s color, including on its local reporting regions', () => {
    const region = box('AAA-REGION', 0);
    const regionalGrid = buildCountryGrid({ type: 'FeatureCollection', features: [{
      ...region, properties: { ...region.properties, parentCountryId: 'AAA' },
    }] });
    const [local] = coverageBars(regionalGrid, { 'AAA-REGION': pubs }).features;
    const [national] = coverageBars(grid, { AAA: pubs }).features;
    const [other] = coverageBars(grid, { BBB: pubs }).features;
    expect(local.properties?.countryColor).toBe(countryColor('AAA'));
    expect(national.properties?.countryColor).toBe(local.properties?.countryColor);
    expect(other.properties?.countryColor).not.toBe(local.properties?.countryColor);
  });
  it('preserves the actual outline for a country smaller than one cell', () => {
    const cell = coverageBars(grid, { TNY: pubs }).features[0];
    expect(cell.geometry.coordinates).toEqual(box('TNY', 70, 0.08).geometry.coordinates);
  });
  it('starts on the covered hemisphere and has a fallback for an empty story', () => {
    expect(initialCoverageCenter(grid, { BBB: pubs })).toEqual([130, 0]);
    expect(initialCoverageCenter(grid, {})).toEqual([12, 25]);
  });
});

describe('U.S. state coverage', () => {
  const countryGrid = buildCountryGrid({type: 'FeatureCollection', features: [box('USA', 0), box('GBR', 110)]});
  const stateGrid = buildCountryGrid({type: 'FeatureCollection', features: [box('CA', 0), box('NV', 10)]}, 0.68);
  const national = {USA: [{name:'National outlet', articleCount: 31, weeklyReachPct: 29}], GBR: pubs};
  it('substitutes matched state article volume only in the U.S.', () => {
    const bars = coverageBars(countryGrid, national, {grid: stateGrid, publishers: {CA: pubs}});
    const ids = new Set(bars.features.map(f => f.properties?.atlasId));
    expect(ids).toEqual(new Set(['CA', 'GBR']));
    const ca = bars.features.filter(f => f.properties?.atlasId === 'CA');
    expect(ca[0].properties?.countryColor).toBe(countryColor('USA'));
    expect(ca.every(f => f.properties?.articleCount === 9 && f.properties?.outletCount === 2 && !f.properties.weeklyReach)).toBe(true);
  });
  it('uses national counts when no state matches and leaves a country with no evidence gray', () => {
    const ids = (bars: ReturnType<typeof coverageBars>) => new Set(bars.features.map(f => f.properties?.atlasId));
    const nationalOnly = coverageBars(countryGrid, national, {grid: stateGrid, publishers: {}});
    expect(ids(nationalOnly)).toEqual(new Set(['USA', 'GBR']));
    expect(nationalOnly.features.find(f => f.properties?.atlasId === 'USA')?.properties?.articleCount).toBe(31);
    expect(ids(coverageBars(countryGrid, {GBR: pubs}, {grid: stateGrid, publishers: {}}))).toEqual(new Set(['GBR']));
    expect(ids(coverageBars(countryGrid, national))).toEqual(new Set(['USA', 'GBR']));
    expect(ids(coverageBars(countryGrid, national, {grid: [], publishers: {CA: pubs}}))).toEqual(new Set(['USA', 'GBR']));
  });
});
