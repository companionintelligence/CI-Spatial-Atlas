/**
 * Auto-composition helpers — turn a bag of geolocated media into an ordered
 * narrative. Used by the `atlas_auto_compose` MCP tool and the REST endpoint.
 */

import { normalizeCamera, resolveInstant, sceneHighlightIds, wallTime } from '@companion-atlas/story';

import type { MediaItem, Scene, Story } from './schema.js';

type LocatedMedia = MediaItem & { location: NonNullable<MediaItem['location']> };

/** The scenes that are made here. A person or an assistant wrote every other one. */
const MADE_HERE = /^scene_auto_/;

/** Where the viewer puts it in time. Without a date that is the end. */
const instantOf = (item: LocatedMedia) => resolveInstant(item.capturedAt, item.location.lon);

/** When a scene begins and when it ends, in the words of the story. */
function edgesOf({ time, camera }: Scene): { text: string; ms: number }[] {
  const lon = normalizeCamera(camera)?.location?.lon;
  return (typeof time === 'string' ? [time] : Object.values(time ?? {})).flatMap((text) => {
    const ms = resolveInstant(text, lon);
    return text && Number.isFinite(ms) ? [{ text, ms }] : [];
  });
}

/**
 * A scene with a camera flight for each photo and video that has a place and is in no other scene, in
 * the order of their dates, and the clock that plays the story. They replace the ones that were made here
 * before, or come at the end the first time. Scenes that somebody wrote stay as they are. Without any
 * media that have a place there is nothing to change.
 */
export function composed(story: Pick<Story, 'scenes' | 'media'>): Partial<Pick<Story, 'scenes' | 'timeline'>> {
  const located = story.media.filter((item): item is LocatedMedia => !!item.location);
  if (located.length === 0) return {};

  const written = story.scenes.filter((scene) => !MADE_HERE.test(scene.id));
  const shown = new Set(written.flatMap(sceneHighlightIds));
  const ordered = located.filter((item) => !shown.has(item.id)).sort((a, b) => instantOf(a) - instantOf(b));
  const made = ordered.map((item, i): Scene => ({
    id: `scene_auto_${i}`,
    title: item.caption || `Stop ${i + 1}`,
    time: item.capturedAt,
    timeEstimated: item.timeEstimated,
    camera: { location: { lat: item.location.lat, lon: item.location.lon }, pitch: -40, range: 2600 },
    mediaIds: [item.id],
    transition: { kind: 'fly', durationMs: 1800 },
  }));

  const before = story.scenes.findIndex((scene) => MADE_HERE.test(scene.id));
  const scenes = before < 0 ? [...written, ...made] : written.toSpliced(before, 0, ...made);

  const edges = scenes.flatMap(edgesOf).sort((a, b) => a.ms - b.ms);
  // One date is no span to play, so the story then keeps the clock it has.
  if (edges.length < 2) return { scenes };
  // A time without a time zone is read at its place, which only the viewer can do. It finds the clock itself then.
  if (edges.some(({ text }) => wallTime(text) !== undefined)) return { scenes, timeline: undefined };
  return { scenes, timeline: { start: edges[0]!.text, stop: edges.at(-1)!.text, multiplier: 600, loop: true } };
}

/** Haversine distance in metres — used to pace camera flight durations. */
export function haversineMeters(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6_371_000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
