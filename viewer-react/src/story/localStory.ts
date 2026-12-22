import { normalizeCamera, sceneHighlightIds, storyEntities, type GeoPoint, type Item, type Story } from '@companion-atlas/story';

/** Someone's own map, empty: what they add must not start inside the bundled demo's date range. */
export function localStoryBase(sample: Story, now: Date = new Date()): Story {
  return {
    schema: sample.schema,
    id: 'local-imports',
    title: 'My map',
    createdAt: now.toISOString(),
    items: [],
    layers: [],
    scenes: [],
  };
}

/** Keep unrepresented features on the globe without drawing an extra CZML
 * billboard under each interactive memory pin. Scene-less stories get pins
 * from their timed, located items in deriveModel. */
export function importedOverlayIds(items: readonly Item[], standalone: Story | null): string[] {
  if (!standalone) return items.map((item) => item.id);
  const pinned = new Set(standalone.scenes.filter((scene) => scene.camera?.location).flatMap(sceneHighlightIds));
  return items.filter((item) => standalone.scenes.length
    ? !pinned.has(item.id)
    : !item.time || !('position' in item && item.position),
  ).map((item) => item.id);
}

/** Points that frame the whole globe, for a map with nothing on it. */
export const WHOLE_GLOBE: GeoPoint[] = [
  { lat: 50, lon: -90 }, { lat: -30, lon: -60 }, { lat: 50, lon: 30 }, { lat: -30, lon: 30 },
];

/** Coordinates that can be framed, including GPX tracks and drawn shapes. */
export function framePoints(story: Story): GeoPoint[] {
  const points: GeoPoint[] = [];
  const add = (point: GeoPoint) => {
    if (Number.isFinite(point.lat) && Number.isFinite(point.lon) &&
        Math.abs(point.lat) <= 90 && Math.abs(point.lon) <= 180) points.push(point);
  };
  for (const item of storyEntities(story)) {
    if ('position' in item && item.position) add(item.position);
    if ('positions' in item && Array.isArray(item.positions)) item.positions.forEach(add);
    if (item.type === 'track') item.path.forEach(add);
  }
  for (const scene of story.scenes) {
    const location = normalizeCamera(scene.camera)?.location;
    if (location) add(location);
  }
  if (points.length <= 4096) return points;

  // A GPX track can have hundreds of thousands of samples. Keep endpoints and
  // geographic extremes while bounding the Cartesian conversion for the fly.
  const sampled: GeoPoint[] = [];
  for (let i = 0; i < 4096; i += 1) sampled.push(points[Math.round(i * (points.length - 1) / 4095)]!);
  for (const key of ['lat', 'lon'] as const) {
    sampled.push(points.reduce((best, p) => p[key] < best[key] ? p : best));
    sampled.push(points.reduce((best, p) => p[key] > best[key] ? p : best));
  }
  return sampled;
}
