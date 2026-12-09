import { LngLat, Marker, type Map as GlobeMap } from 'maplibre-gl';
import type { FeatureCollection, Polygon } from 'geojson';

// Pick a few well-separated cells from the bars that are actually drawn. A state
// or region can be the only place in its country with coverage for this story.
function emitterLocations(bars: FeatureCollection<Polygon>, id: string, label: LngLat) {
  const points: LngLat[] = [];
  for (const bar of bars.features) {
    const p = bar.properties;
    if (!p || (p.parentCountryId ?? (p.stateCode ? 'USA' : p.atlasId)) !== id) continue;
    const ring = bar.geometry.coordinates[0];
    if (!ring.length) continue;
    // Our regular grid cells have opposite vertices. Small islands sometimes
    // use their actual outline instead, so keep their anchor on that footprint.
    const [lng, lat] = ring.length === 7
      ? [(ring[0][0] + ring[3][0]) / 2, (ring[0][1] + ring[3][1]) / 2]
      : ring[0];
    points.push(new LngLat(lng, lat));
  }
  if (!points.length) return [];
  const first = points.reduce((best, point) => label.distanceTo(point) < label.distanceTo(best) ? point : best);
  const picks = [first];
  const distances = points.map(point => first.distanceTo(point));
  while (picks.length < 7) {
    let index = 0;
    for (let i = 1; i < distances.length; i++) if (distances[i] > distances[index]) index = i;
    if (distances[index] < 300_000) break;
    const next = points[index];
    picks.push(next);
    points.forEach((point, i) => { distances[i] = Math.min(distances[i], next.distanceTo(point)); });
  }
  return picks;
}

export function highlightCountry(
  map: GlobeMap, bars: FeatureCollection<Polygon>, id: string, label: [number, number],
) {
  const locations = emitterLocations(bars, id, LngLat.convert(label));
  const markers = locations.map((coordinates, index) => {
    const element = document.createElement('div');
    element.className = 'atlas-country-beacon';
    element.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) {
      const spark = document.createElement('i');
      spark.style.setProperty('--drift', `${(i - 2) * 5}px`);
      spark.style.animationDelay = `-${(index * 0.21 + i * 0.29).toFixed(2)}s`;
      element.appendChild(spark);
    }
    return new Marker({ element, opacityWhenCovered: 0 }).setLngLat(coordinates).addTo(map);
  });
  return () => markers.forEach(marker => marker.remove());
}
