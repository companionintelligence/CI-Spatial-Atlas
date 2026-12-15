import { storyEntities, type GeoPoint, type Story } from '@companion-atlas/story';

/** A file import starts a local story without the bundled demo's date range. */
export function localStoryBase(sample: Story, now: Date = new Date()): Story {
  return {
    schema: sample.schema,
    id: 'local-imports',
    title: 'My local atlas',
    createdAt: now.toISOString(),
    items: [],
    layers: [],
    scenes: [],
  };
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
    if (scene.camera?.location) add(scene.camera.location);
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
