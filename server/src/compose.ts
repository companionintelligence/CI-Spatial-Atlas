/**
 * Auto-composition helpers — turn a bag of geolocated media into an ordered
 * narrative. Used by the `atlas_auto_compose` MCP tool and the REST endpoint.
 */
import type { MediaItem, Scene, Story } from './schema.js';

/** Compose's own scenes. Every other id was written by a person or an agent. */
const COMPOSED = /^scene_auto_/;

type LocatedMedia = MediaItem & { location: NonNullable<MediaItem['location']> };

/**
 * The scenes a story holds after auto-composing.
 *
 * Compose replaces only what it generated before. Authored scenes stay where
 * they are, and media they already show does not get a second scene. The new
 * run takes the place of the old one, or goes at the end the first time. With
 * no located media there is nothing to compose and nothing changes.
 */
export function composeScenes(
  scenes: readonly Scene[],
  media: readonly MediaItem[],
  { narrate = false } = {},
): Scene[] {
  const located = media.filter((m): m is LocatedMedia => !!m.location);
  if (!located.length) return [...scenes];

  const authored = scenes.filter((s) => !COMPOSED.test(s.id));
  const shown = new Set(authored.flatMap((s) => s.mediaIds ?? []));
  const composed: Scene[] = located
    .filter((m) => !shown.has(m.id))
    .sort((a, b) => sceneInstantFromTime(a.capturedAt) - sceneInstantFromTime(b.capturedAt))
    .map((m, i) => ({
      id: `scene_auto_${i}`,
      title: m.caption ?? `Stop ${i + 1}`,
      ...(narrate ? { narrative: m.caption } : {}),
      time: m.capturedAt,
      camera: { location: { lat: m.location.lat, lon: m.location.lon }, pitch: -40, range: 2600 },
      mediaIds: [m.id],
      transition: { kind: 'fly', durationMs: 1800 },
    }));

  const first = scenes.findIndex((s) => COMPOSED.test(s.id));
  const at = first < 0 ? authored.length : first;
  return [...authored.slice(0, at), ...composed, ...authored.slice(at)];
}

/** A playback window around every timed scene, or the current one if there are
 *  not two instants to span. */
export function timelineFor(scenes: readonly Scene[], current: Story['timeline']): Story['timeline'] {
  const times = scenes
    .flatMap((s) => (typeof s.time === 'string' ? [s.time] : s.time ? [s.time.start, s.time.stop] : []))
    .filter((t) => Number.isFinite(Date.parse(t)))
    .sort((a, b) => Date.parse(a) - Date.parse(b));
  return times.length >= 2
    ? { start: times[0]!, stop: times[times.length - 1]!, multiplier: 600, loop: true }
    : current;
}

/** Parse an optional ISO time to a sortable instant (missing → end of list). */
export function sceneInstantFromTime(time?: string): number {
  if (!time) return Number.POSITIVE_INFINITY;
  const ms = Date.parse(time);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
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
