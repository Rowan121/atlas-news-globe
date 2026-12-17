import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Map as MapLibreMap,
  setWorkerUrl,
  type GeoJSONSource,
  type MapGeoJSONFeature,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type {
  ExpressionSpecification,
  StyleSpecification,
} from '@maplibre/maplibre-gl-style-spec';
import type { FeatureCollection, Geometry } from 'geojson';
import type { Country, GlobeViewProps } from './types';
import { flagTheme } from './flag-theme';
import { countryDisplayName, countryFlag, placeNameInSentence, storyRankLabel } from './country-display';
import { indexRegions, regionalCoverage, type RegionIndex, type RegionBoundaries } from './regional-coverage';
import {
  buildCountryGrid,
  initialCoverageCenter,
  type CountryGrid,
} from './coverage-bars';
import 'maplibre-gl/dist/maplibre-gl.css';
import './GlobeView.css';

const SOURCE_ID = 'atlas-countries';
const FILL_ID = 'atlas-country-fill';
const BORDER_ID = 'atlas-country-borders';
const REGIONS_SOURCE_ID = 'atlas-local-regions';
const REGIONS_FILL_ID = 'atlas-region-fill';
const INITIAL_CENTER: [number, number] = [12, 25];

// MapLibre 6 ships its worker as an external ES module; include it in the Vite
// asset graph so GeoJSON processing works in both development and production.
setWorkerUrl(maplibreWorkerUrl);

type CountryProperties = Record<string, unknown> & {
  atlasId: string;
  atlasName: string;
  atlasLongitude: number;
  atlasLatitude: number;
};

function globeZoom(container: HTMLElement, latitude = INITIAL_CENTER[1]) {
  // MapLibre's perspective globe projects smaller than its world-size diameter.
  // This fit targets an approximately 86% disk, leaving room around the rim.
  const diameter =
    Math.max(240, Math.min(container.clientWidth, container.clientHeight)) *
    1.06;
  return Math.log2(
    (diameter * Math.PI * Math.cos((latitude * Math.PI) / 180)) / 512,
  );
}

function countryZoom(container: HTMLElement, row: CountryGrid[number], isState: boolean) {
  const worldZoom = globeZoom(container, row.country.coordinates[1]);
  if (!isState) return worldZoom + Math.log2(1.12);

  // State selections use the closer regional view.
  const extent = Math.max(1, Math.sqrt(row.cells.length));
  const extra = Math.max(0.9, Math.min(2.6, Math.log2(42 / extent)));
  return Math.min(6, worldZoom + extra + 1);
}

function reduceMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function createStyle(): StyleSpecification {
  return {
    version: 8,
    projection: { type: 'globe' },
    sky: {
      'sky-color': '#f5f6f7',
      'horizon-color': '#f5f6f7',
      'fog-color': '#f5f6f7',
      'sky-horizon-blend': 0,
      'horizon-fog-blend': 0,
      'atmosphere-blend': 0,
    },
    sources: {},
    layers: [
      {
        id: 'ocean',
        type: 'background',
        paint: { 'background-color': '#e4ecee' },
      },
    ],
  };
}

function countryFromFeature(
  feature: MapGeoJSONFeature | undefined,
): Country | null {
  const properties = feature?.properties;
  if (!properties?.atlasId) return null;
  return {
    id: String(properties.atlasId),
    name: String(properties.atlasName),
    coordinates: [
      Number(properties.atlasLongitude),
      Number(properties.atlasLatitude),
    ],
  };
}

function countryCollection(
  input: FeatureCollection,
): FeatureCollection<Geometry, CountryProperties> {
  return {
    type: 'FeatureCollection',
    features: input.features.map((feature) => {
      const source = feature.properties ?? {};
      const id =
        source.ISO_A3 && source.ISO_A3 !== '-99'
          ? source.ISO_A3
          : source.ADM0_A3;
      // Natural Earth's label point is inside its named country, unlike a bbox center
      // for countries with territories on both sides of the antimeridian.
      return {
        ...feature,
        id: String(id),
        properties: {
          atlasId: String(id),
          atlasName: countryDisplayName(String(id), String(source.NAME_EN || source.ADMIN)),
          atlasLongitude: Number(source.LABEL_X),
          atlasLatitude: Number(source.LABEL_Y),
        },
      };
    }),
  };
}

function paintCountries(map: MapLibreMap) {
  if (!map.getLayer(FILL_ID)) return;
  map.setPaintProperty(FILL_ID, 'fill-color', [
    'case',
    ['any', ['boolean', ['feature-state', 'selected'], false], ['boolean', ['feature-state', 'preview'], false]],
    ['to-color', ['feature-state', 'flagColor'], '#bbc6c5'],
    ['boolean', ['feature-state', 'hover'], false],
    '#c2cecc',
    '#d4dbd9',
  ] as ExpressionSpecification);
  map.setPaintProperty(BORDER_ID, 'line-color', [
    'case',
    ['boolean', ['feature-state', 'selected'], false],
    '#3b4855',
    ['boolean', ['feature-state', 'hover'], false],
    '#65727e',
    '#f5f6f7',
  ] as ExpressionSpecification);
}

function localCoverage(
  selectedId: string | undefined,
  states: Awaited<ReturnType<typeof loadStateBoundaries>> | undefined,
  statePublishers: GlobeViewProps['usStatePublishers'],
  regional: ReturnType<typeof regionalCoverage> | undefined,
): FeatureCollection {
  if (!selectedId) return { type: 'FeatureCollection', features: [] };
  const us = selectedId === 'USA';
  const publishers = us ? statePublishers : regional?.publishers;
  if (!publishers) return { type: 'FeatureCollection', features: [] };
  const features = us ? states?.features : regional?.boundaries.features.filter(
    feature => feature.properties.parentCountryId === selectedId,
  );
  const color = flagTheme(selectedId)['--flag-primary'];
  return {
    type: 'FeatureCollection',
    features: (features ?? []).map(({ geometry, properties }) => {
      const code = 'atlasId' in properties ? properties.atlasId : properties.code;
      const articleCount = publishers[code]?.reduce((total, p) => total + p.articleCount, 0) ?? 0;
      return {
        type: 'Feature', geometry,
        properties: {
          parentCountryId: selectedId, color, articleCount,
          ...(us ? { stateCode: code, atlasName: properties.name } : {}),
        },
      };
    }),
  };
}

async function loadStateBoundaries(signal: AbortSignal) {
  const response = await fetch(`${import.meta.env.BASE_URL}data/us-states.geojson`, { signal });
  if (!response.ok) throw new Error('State boundaries unavailable');
  const result = await response.json() as FeatureCollection<Geometry, {code: string; name: string}>;
  if (!Array.isArray(result.features) || result.features.length !== 51 ||
      result.features.some(f => !f.properties?.code || !f.properties.name ||
        (f.geometry?.type !== 'Polygon' && f.geometry?.type !== 'MultiPolygon'))) {
    throw new Error('Incomplete state boundaries');
  }
  return result;
}

export function GlobeView(props: GlobeViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const propsRef = useRef(props);
  const hoveredIdRef = useRef<string | null>(null);
  const previousCameraCountry = useRef<GlobeViewProps['selectedCountry']>(null);
  const previewOrigin = useRef<{center: [number, number]; zoom: number} | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const gridRef = useRef<CountryGrid>([]);
  const [states, setStates] = useState<Awaited<ReturnType<typeof loadStateBoundaries>>>();
  const [regionIndex, setRegionIndex] = useState<RegionIndex>();
  const selectedId = props.selectedCountry?.id;
  const regional = useMemo(
    () => regionIndex && selectedId && selectedId !== 'USA'
      ? regionalCoverage(regionIndex, props.storyArticles) : undefined,
    [regionIndex, props.storyArticles, selectedId],
  );
  const initialCenterRef = useRef<[number, number]>(INITIAL_CENTER);
  const foundCenterRef = useRef(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [tooltip, setTooltip] = useState<{
    country: Country;
    state?: { code: string; name: string };
    x: number;
    y: number;
  } | null>(null);
  propsRef.current = props;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let disposed = false;
    let loaded = false;
    let previousFitZoom = globeZoom(container);
    let map: MapLibreMap;
    const controller = new AbortController();
    hoveredIdRef.current = null;
    selectedIdRef.current = null;
    setTooltip(null);
    setStates(undefined);
    setRegionIndex(undefined);
    foundCenterRef.current = false;
    initialCenterRef.current = INITIAL_CENTER;
    setReady(false);
    setFailed(false);
    try {
      map = new MapLibreMap({
        container,
        style: createStyle(),
        center: INITIAL_CENTER,
        zoom: previousFitZoom,
        minZoom: -1,
        maxZoom: 7,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
        renderWorldCopies: false,
      });
    } catch {
      setFailed(true);
      return;
    }
    mapRef.current = map;
    const loadTimeout = window.setTimeout(() => {
      if (!disposed && !loaded) setFailed(true);
    }, 15_000);
    map.on('error', () => {
      if (!disposed) setFailed(true);
    });
    map.on('idle', () => {
      if (
        disposed ||
        loaded ||
        !map.getLayer(FILL_ID) ||
        !map.isSourceLoaded(SOURCE_ID)
      )
        return;
      if (map.queryRenderedFeatures({ layers: [FILL_ID] }).length === 0) return;
      loaded = true;
      window.clearTimeout(loadTimeout);
      setFailed(false);
      setReady(true);
    });
    map.touchZoomRotate.disableRotation();
    void loadStateBoundaries(controller.signal)
      .then(collection => { if (!disposed) setStates(collection); })
      .catch(() => { /* Country selection still works without state boundaries. */ });
    // The optional registry can arrive after the globe. Only regions with a matched
    // article need geometry in MapLibre's tile worker for the current story.
    void fetch(`${import.meta.env.BASE_URL}data/coverage-regions.json`, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const collection = await response.json() as RegionBoundaries;
        if (!disposed && Array.isArray(collection?.features)) setRegionIndex(indexRegions(collection));
      })
      .catch(() => { /* Country coverage remains available offline or with an older deployment. */ });
    map.on('load', async () => {
      try {
        const response = await fetch(
          `${import.meta.env.BASE_URL}data/countries.geojson`,
          { signal: controller.signal },
        );
        if (!response.ok) throw new Error('Country boundaries unavailable');
        const countries = countryCollection(
          (await response.json()) as FeatureCollection,
        );
        if (disposed) return;
        map.addSource(SOURCE_ID, {
          type: 'geojson',
          data: countries,
          attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>',
          promoteId: 'atlasId',
        });
        map.addLayer({
          id: FILL_ID,
          type: 'fill',
          source: SOURCE_ID,
          paint: {
            'fill-color': '#d4dbd9',
            'fill-opacity': ['case', ['boolean', ['feature-state', 'selected'], false], 0.58, 1],
            'fill-color-transition': { duration: reduceMotion() ? 0 : 180 },
          },
        });
        map.addLayer({
          id: BORDER_ID,
          type: 'line',
          source: SOURCE_ID,
          paint: {
            'line-color': '#f5f6f7',
            'line-width': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              1.7,
              ['boolean', ['feature-state', 'hover'], false],
              1.2,
              0.55,
            ],
            'line-opacity': 0.9,
          },
        });
        const grid = buildCountryGrid(countries);
        gridRef.current = grid;
        const publishers = propsRef.current.publishersByCountry;
        if (Object.keys(publishers).length) {
          initialCenterRef.current = initialCoverageCenter(grid, publishers);
          foundCenterRef.current = true;
          previousFitZoom = globeZoom(container, initialCenterRef.current[1]);
          map.jumpTo({
            center: initialCenterRef.current,
            zoom: previousFitZoom,
          });
        }
        map.addSource(REGIONS_SOURCE_ID, {
          type: 'geojson', tolerance: 0.045, data: {type: 'FeatureCollection', features: []},
        });
        map.addLayer({
          id: REGIONS_FILL_ID, type: 'fill', source: REGIONS_SOURCE_ID,
          paint: {
            'fill-color': ['get', 'color'],
            'fill-opacity': ['interpolate', ['linear'], ['get', 'articleCount'],
              0, 0, 1, 0.3, 3, 0.45, 7, 0.6, 16, 0.8, 40, 1],
          },
        }, BORDER_ID);
        map.addLayer({
          id: 'atlas-region-borders', type: 'line', source: REGIONS_SOURCE_ID,
          paint: { 'line-color': '#f5f6f7', 'line-opacity': 0.8,
            'line-width': ['interpolate', ['linear'], ['zoom'], 0, 0.35, 5, 0.95] },
        }, BORDER_ID);
        paintCountries(map);
        if (propsRef.current.selectedCountry) {
          selectedIdRef.current = propsRef.current.selectedCountry.id;
          map.setFeatureState(
            { source: SOURCE_ID, id: selectedIdRef.current },
            { selected: true, flagColor: flagTheme(selectedIdRef.current)['--flag-primary'] },
          );
        }
        const clearHover = () => {
          if (hoveredIdRef.current)
            map.setFeatureState(
              { source: SOURCE_ID, id: hoveredIdRef.current },
              { hover: false },
            );
          hoveredIdRef.current = null;
          map.getCanvas().style.cursor = '';
          propsRef.current.onCountryHover(null);
          setTooltip(null);
        };
        const byCountry = new Map(grid.map(({ country }) => [country.id, country]));
        const clickedCountry = (feature: MapGeoJSONFeature | undefined) => {
          if (feature?.properties?.parentCountryId) return byCountry.get(String(feature.properties.parentCountryId));
          return countryFromFeature(feature);
        };
        const featureAt = (point: { x: number; y: number }) => {
          const features = map.queryRenderedFeatures([point.x, point.y], { layers: [REGIONS_FILL_ID, FILL_ID] });
          return features.find(feature => feature.layer.id === REGIONS_FILL_ID &&
            feature.properties.parentCountryId === propsRef.current.selectedCountry?.id)
            ?? features.find(feature => feature.layer.id === FILL_ID);
        };
        map.on('mousemove', (event) => {
          if (map.isMoving()) return;
          const feature = featureAt(event.point);
          const country = clickedCountry(feature);
          if (!country) {
            clearHover();
            return;
          }
          map.getCanvas().style.cursor = 'pointer';
          if (hoveredIdRef.current !== country.id) {
            if (hoveredIdRef.current)
              map.setFeatureState(
                { source: SOURCE_ID, id: hoveredIdRef.current },
                { hover: false },
              );
            hoveredIdRef.current = country.id;
            map.setFeatureState(
              { source: SOURCE_ID, id: country.id },
              { hover: true },
            );
            propsRef.current.onCountryHover(country);
          }
          const state = propsRef.current.selectedCountry?.id === 'USA' && feature?.properties?.stateCode
            ? { code: String(feature.properties.stateCode), name: String(feature.properties.atlasName) }
            : undefined;
          setTooltip({ country, state, x: event.point.x, y: event.point.y });
        });
        map.on('mouseout', clearHover);
        map.on('movestart', clearHover);
        map.on('click', (event) => {
          const feature = featureAt(event.point);
          const country = clickedCountry(feature);
          if (!country) return;
          const state = feature?.properties;
          if (propsRef.current.selectedCountry?.id === 'USA' && state?.stateCode) {
            propsRef.current.onCountrySelect({ ...country, state: {
              code: String(state.stateCode), name: String(state.atlasName),
              coordinates: [event.lngLat.lng, event.lngLat.lat],
            } });
          } else {
            propsRef.current.onCountrySelect(country);
          }
        });
      } catch {
        if (!disposed) setFailed(true);
      }
    });
    const observer = new ResizeObserver(() => {
      if (!container.clientWidth || !container.clientHeight) return;
      const nextFitZoom = globeZoom(container, initialCenterRef.current[1]);
      const userZoomOffset = map.getZoom() - previousFitZoom;
      map.resize();
      if (Math.abs(nextFitZoom - previousFitZoom) > 0.01) {
        map.jumpTo({ zoom: nextFitZoom + userZoomOffset });
      }
      previousFitZoom = nextFitZoom;
    });
    observer.observe(container);
    return () => {
      disposed = true;
      window.clearTimeout(loadTimeout);
      controller.abort();
      observer.disconnect();
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (map && ready) {
      if (
        !foundCenterRef.current &&
        Object.keys(props.publishersByCountry).length &&
        containerRef.current
      ) {
        initialCenterRef.current = initialCoverageCenter(
          gridRef.current,
          props.publishersByCountry,
        );
        foundCenterRef.current = true;
        map.jumpTo({
          center: initialCenterRef.current,
          zoom: globeZoom(containerRef.current, initialCenterRef.current[1]),
        });
      }
    }
  }, [props.publishersByCountry, ready]);

  useEffect(() => {
    const source = mapRef.current?.getSource<GeoJSONSource>(REGIONS_SOURCE_ID);
    if (ready && source) {
      void source.setData(localCoverage(selectedId, states, props.usStatePublishers, regional));
    }
  }, [ready, selectedId, states, props.usStatePublishers, regional]);

  useEffect(() => {
    const map = mapRef.current;
    const container = containerRef.current;
    if (!ready || !map || !container) return;
    const selected = props.selectedCountry;
    const changed = selected !== previousCameraCountry.current;
    previousCameraCountry.current = selected;
    if (changed) previewOrigin.current = null;
    const preview = props.highlightedCountryId;
    const row = gridRef.current.find(({ country }) => country.id === (preview || selected?.id));
    const duration = reduceMotion() ? 0 : 650;
    if (preview && row) {
      // Debounce passing across adjacent rows, then center even nearby countries.
      const timer = window.setTimeout(() => {
        previewOrigin.current ??= {center: map.getCenter().toArray(), zoom: map.getZoom()};
        map.easeTo({ center: row.country.coordinates,
          zoom: selected ? countryZoom(container, row, false) : previewOrigin.current.zoom,
          duration });
      }, 100);
      return () => window.clearTimeout(timer);
    }
    const origin = previewOrigin.current;
    previewOrigin.current = null;
    if (!changed && !origin) return;
    if (selected && row) {
      map.easeTo({ center: selected.state?.coordinates ?? row.country.coordinates,
        zoom: countryZoom(container, row, Boolean(selected.state)), duration });
    } else {
      const center = initialCenterRef.current;
      map.easeTo({ ...(origin ?? { center, zoom: globeZoom(container, center[1]) }), duration });
    }
  }, [props.selectedCountry, props.highlightedCountryId, ready]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !ready || !map.getSource(SOURCE_ID)) return;
    if (selectedIdRef.current)
      map.setFeatureState(
        { source: SOURCE_ID, id: selectedIdRef.current },
        { selected: false },
      );
    selectedIdRef.current = props.selectedCountry?.id ?? null;
    if (selectedIdRef.current)
      map.setFeatureState(
        { source: SOURCE_ID, id: selectedIdRef.current },
        { selected: true, flagColor: flagTheme(selectedIdRef.current)['--flag-primary'] },
      );
  }, [props.selectedCountry, ready]);

  useEffect(() => {
    const map = mapRef.current;
    const id = props.highlightedCountryId;
    if (!ready || !map || !id) return;
    map.setFeatureState({source: SOURCE_ID, id}, {preview: true, flagColor: flagTheme(id)['--flag-primary']});
    return () => {
      if (mapRef.current === map) map.setFeatureState({source: SOURCE_ID, id}, {preview: false});
    };
  }, [ready, props.highlightedCountryId]);

  const place = tooltip?.state?.name ?? tooltip?.country.name;
  const storyRank = tooltip?.state
    ? props.storyStateRanks?.[tooltip.state.code]
    : tooltip && props.storyCountryRanks[tooltip.country.id];
  const browsing = props.mode === 'world';
  const storyLabel = storyRank ? storyRankLabel(storyRank, place) : place;
  const width = containerRef.current?.clientWidth ?? 300;
  const height = containerRef.current?.clientHeight ?? 300;
  const tooltipWidth = Math.min(295, width - 16);
  const tooltipLeft = tooltip
    ? Math.max(
        8,
        tooltip.x + 14 + tooltipWidth <= width
          ? tooltip.x + 14
          : tooltip.x - tooltipWidth - 14,
      )
    : 0;
  const tooltipPosition = tooltip && tooltip.y > height / 2
    ? { bottom: height - tooltip.y + 12 }
    : { top: (tooltip?.y ?? 0) + 12 };

  return (
    <div className={`atlas-globe atlas-globe--${props.mode}`}>
      <div
        ref={containerRef}
        className="atlas-globe-canvas"
        aria-label={browsing
          ? 'Interactive world globe. Drag to rotate, scroll or pinch to zoom, and select a country to see its most read stories.'
          : 'Interactive world globe. Darker shading within a selected country shows more articles from local outlets covering this story. Hover to see the story’s local rank. Drag to rotate, scroll or pinch to zoom, and select a country to browse its stories.'}
      />
      {!ready && !failed && (
        <div className="atlas-globe-status" role="status">
          Loading the world
        </div>
      )}
      {failed && (
        <div className="atlas-globe-status atlas-globe-error" role="status">
          The 3D globe is unavailable. You can still choose a story in the panel.
        </div>
      )}
      {tooltip && (
        <div
          className="atlas-globe-tooltip"
          style={{ left: tooltipLeft, ...tooltipPosition, width: tooltipWidth }}
        >
          <strong className="atlas-hover-country">
            <span className="country-flag" aria-hidden="true">{countryFlag(tooltip.country.id)}</span>
            <span>{browsing ? `See most read in ${placeNameInSentence(tooltip.country.name)}` : storyLabel}</span>
          </strong>
          {!browsing && !storyRank && <small className="atlas-hover-empty">This story is unranked here.</small>}
        </div>
      )}
    </div>
  );
}
