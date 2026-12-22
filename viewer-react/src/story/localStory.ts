import { sceneHighlightIds, storyEntities, type GeoPoint, type Item, type Story } from '@companion-atlas/story';
import { placeInView } from '../authoring/camera.js';

/** The id of someone's own map, and of every export of one. */
export const OWN_MAP = 'local-imports';

/** Someone's own map, empty: what they add must not start inside the bundled demo's date range. */
export function localStoryBase(sample: Story, now: Date = new Date()): Story {
  return {
    schema: sample.schema,
    id: OWN_MAP,
    title: 'My map',
    createdAt: now.toISOString(),
    items: [],
    layers: [],
    scenes: [],
  };
}

/** The imported items that the globe draws itself. The others have a pin: their own, as one of the
 * `memories` of the story, or that of a scene which shows them. A photo with a pin of its own is still
 * listed, for the Images checkbox. */
export function importedOverlayIds(items: readonly Item[], story: Story | null, memories: readonly { id: string }[]): string[] {
  const scenes = new Set(story?.scenes.filter((scene) => placeInView(scene.camera)).flatMap(sceneHighlightIds));
  const pinned = new Set(memories.map((memory) => memory.id));
  return items
    .filter(({ id, type }) => !scenes.has(id) && (!pinned.has(id) || type === 'photo' || type === 'video'))
    .map((item) => item.id);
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
    const location = placeInView(scene.camera);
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
