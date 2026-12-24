/**
 * Auto-composition helpers — turn a bag of geolocated media into an ordered
 * narrative. Used by the `atlas_auto_compose` MCP tool and the REST endpoint.
 */

import { resolveInstant, sceneHighlightIds } from '@companion-atlas/story';

import type { MediaItem, Scene, Story } from './schema.js';

type LocatedMedia = MediaItem & { location: NonNullable<MediaItem['location']> };

/** The scenes that are made here. A person or an assistant wrote every other one. */
const MADE_HERE = /^scene_auto_/;

/** Where the viewer puts it in time. Without a date that is the end. */
const instantOf = (item: LocatedMedia) => resolveInstant(item.capturedAt, item.location.lon);

const viewOf = ({ lat, lon }: LocatedMedia['location']) => ({ location: { lat, lon }, pitch: -40, range: 2600 });

type Places = Map<string, MediaItem['location']>;
const placesOf = (media: MediaItem[]): Places => new Map(media.map((item) => [item.id, item.location]));

/**
 * A scene that names media but no camera looks at the first of them that has a place. A story can hold tens
 * of thousands of media and a scene as many names, so it takes the media in once and does not search them.
 */
export function framed(scene: Scene, media: MediaItem[], places?: Places): Scene {
  if (scene.camera) return scene;
  places ??= placesOf(media);
  for (const id of sceneHighlightIds(scene)) {
    const location = places.get(id);
    if (location) return { ...scene, camera: viewOf(location) };
  }
  return scene;
}

/**
 * A scene with a camera flight for each photo and video that has a place and is in no other scene, in
 * the order of their dates. They replace the ones that were made here before, or come at the end the
 * first time. Scenes that somebody wrote stay, and get the view of their media if they have none.
 * The story's clock stays as it is, too. A story without one plays from its first date to its last in
 * under a minute. Without any media that have a place there is nothing to change.
 */
export function composed(story: Pick<Story, 'scenes' | 'media'>): Partial<Pick<Story, 'scenes'>> {
  const located = story.media.filter((item): item is LocatedMedia => !!item.location);
  if (located.length === 0) return {};

  const places = placesOf(story.media);
  const written = story.scenes.flatMap((scene) => (MADE_HERE.test(scene.id) ? [] : framed(scene, story.media, places)));
  const shown = new Set(written.flatMap(sceneHighlightIds));
  const ordered = located.filter((item) => !shown.has(item.id)).sort((a, b) => instantOf(a) - instantOf(b));
  const made = ordered.map((item, i): Scene => ({
    id: `scene_auto_${i}`,
    title: item.caption || `Stop ${i + 1}`,
    time: item.capturedAt,
    timeEstimated: item.timeEstimated,
    camera: viewOf(item.location),
    mediaIds: [item.id],
    transition: { kind: 'fly', durationMs: 1800 },
  }));

  const before = story.scenes.findIndex((scene) => MADE_HERE.test(scene.id));
  return { scenes: before < 0 ? [...written, ...made] : written.toSpliced(before, 0, ...made) };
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
