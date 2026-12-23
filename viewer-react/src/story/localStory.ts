import { normalizeCamera, sceneHighlightIds, storyEntities, type GeoPoint, type Item, type Story } from '@companion-atlas/story';

/** The id of the story a file import builds, and so of its own export. */
export const LOCAL_STORY_ID = 'local-imports';

/** A place an import or upload put in the story, with words of its own, that
 * belongs in the list even without a date. Bare points stay on the map only, and
 * drawn annotations and Memory results keep their own rules. */
export function listsWithoutDate(item: Pick<Item, 'type' | 'time' | 'title' | 'description' | 'source'> & { position?: unknown }): boolean {
  const kind = item.source?.kind;
  return !item.time && !!item.position && !!(item.title || item.description) &&
    (item.type === 'marker' || item.type === 'photo' || item.type === 'video') &&
    (!kind || kind === 'import' || kind === 'upload');
}

/** A file import starts a local story without the bundled demo's date range. */
export function localStoryBase(sample: Story, now: Date = new Date()): Story {
  return {
    schema: sample.schema,
    id: LOCAL_STORY_ID,
    title: 'My local atlas',
    createdAt: now.toISOString(),
    items: [],
    layers: [],
    scenes: [],
  };
}

/** Keep unrepresented features on the globe without drawing an extra CZML
 * billboard under each interactive memory pin. Scene-less stories and the local
 * atlas's own export get pins from their located items in deriveModel. */
export function importedOverlayIds(items: readonly Item[], standalone: Story | null): string[] {
  if (!standalone) return items.map((item) => item.id);
  const pinned = new Set(standalone.scenes.filter((scene) => normalizeCamera(scene.camera)?.location).flatMap(sceneHighlightIds));
  const fromItems = !standalone.scenes.length || standalone.id === LOCAL_STORY_ID;
  const hasPin = (item: Item) => fromItems && 'position' in item && !!item.position && (!!item.time || listsWithoutDate(item));
  return items.filter((item) => !pinned.has(item.id) && !hasPin(item)).map((item) => item.id);
}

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
