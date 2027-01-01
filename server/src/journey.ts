/**
 * The stops of a journey from Companion Memory as scenes of a story: the `atlas_add_journey` MCP tool. Which memories
 * make a stop and which are folded into one is `journeyStops` in the story schema, the same as in the viewer.
 */

import { nearJourneyVisit, sameJourneyPlace, type JourneyStop } from '@companion-atlas/story';

import type { MediaItem, Scene, Story } from './schema.js';

/** The scenes that are made here, one for each stop, by the id of the memory that stands for it. */
export const stopSceneId = (stop: Pick<JourneyStop, 'id'>): string => `scene_stop_${stop.id.replace(/^mem:/, '')}`;

/** The id that Memory gives the memory, as a `MediaItem` has it in `sourceMemoryId`. */
const memoryIdOf = (id: string): string => id.replace(/^mem:/, '');

const msOf = (text: string): number => Date.parse(text);

/**
 * Whether the story has a scene for a stop already. A story keeps no list of the memories in each stop, so a read
 * over other days that makes another memory stand for a stop is caught by what the scenes show:
 *
 * - one of its memories has a stop scene of its own, or is the picture of one (a wider read found the visit that a
 *   photo stood for); or
 * - it falls within an existing stop (a narrower read can return just the photos or part of a split visit).
 *   A visit must also match the place. Distinct visits can overlap or meet at the same instant.
 */
function stopsThere(story: Pick<Story, 'scenes' | 'media'>): (stop: JourneyStop) => boolean {
  const memoryOfMedia = new Map(story.media.flatMap((item) => (item.sourceMemoryId ? [[item.id, item.sourceMemoryId] as const] : [])));
  const named = new Set<string>();
  const lasting: Array<{ start: number; stop: number; scene: Scene }> = [];
  for (const scene of story.scenes) {
    if (!scene.id.startsWith('scene_stop_')) continue;
    named.add(scene.id);
    for (const mediaId of scene.mediaIds ?? []) {
      const memory = memoryOfMedia.get(mediaId);
      if (memory) named.add(stopSceneId({ id: memory }));
    }
    if (scene.time && typeof scene.time === 'object') {
      const [start, stop] = [msOf(scene.time.start), msOf(scene.time.stop)];
      if (Number.isFinite(start) && Number.isFinite(stop) && stop > start) lasting.push({ start, stop, scene });
    }
  }
  return (stop) => {
    if (stop.memberIds.some((id) => named.has(stopSceneId({ id })))) return true;
    const at = msOf(stop.start);
    const end = stop.end ? msOf(stop.end) : at;
    return lasting.some(({ start, stop: until, scene }) => {
      if (at < start || end > until) return false;
      // Older stop scenes may have only a time window. Keep their photo deduplication,
      // but never discard a distinct visit when we cannot compare the places.
      if (!scene.camera) return !stop.visit;
      const place = { ...scene.camera.location, title: scene.title, visit: true };
      return stop.visit ? sameJourneyPlace(place, stop) : nearJourneyVisit(place, stop);
    });
  };
}

/**
 * The story with a scene for each stop that it has no scene for yet, in time order after those it has. Each shows its
 * picture: its own photo or video, or the first one taken during its visit. A picture that the story has already is
 * shown again but not added twice.
 *
 * @param pictures What `ingest` made of the photos and videos of the stops, each with its `sourceMemoryId`.
 */
export function withJourney(story: Pick<Story, 'scenes' | 'media'>, stops: readonly JourneyStop[], pictures: readonly MediaItem[]): Pick<Story, 'scenes' | 'media'> {
  const mediaThere = new Map(story.media.flatMap((item) => (item.sourceMemoryId ? [[item.sourceMemoryId, item.id] as const] : [])));
  const fresh = new Map(pictures.flatMap((item) => (item.sourceMemoryId ? [[item.sourceMemoryId, item] as const] : [])));
  const added: MediaItem[] = [];
  const had = stopsThere(story);
  const scenes = stops.filter((stop) => !had(stop)).map((stop, i): Scene => {
    const memory = memoryIdOf(stop.pictureId ?? stop.id);
    let mediaId = mediaThere.get(memory);
    const picture = mediaId ? undefined : fresh.get(memory);
    if (picture) {
      added.push(picture);
      mediaThere.set(memory, (mediaId = picture.id));
    }
    return {
      id: stopSceneId(stop),
      title: stop.title || `Stop ${story.scenes.length + i + 1}`,
      // A visit lasts. The viewer takes how long from its end.
      time: stop.end ? { start: stop.start, stop: stop.end } : stop.start,
      camera: { location: { lat: stop.lat, lon: stop.lon }, pitch: -40, range: 2600 },
      ...(mediaId ? { mediaIds: [mediaId] } : {}),
      transition: { kind: 'fly', durationMs: 1800 },
    };
  });
  return { scenes: [...story.scenes, ...scenes], media: [...story.media, ...added] };
}

/** The photos and videos that the stops show, each once, to `ingest` as they are. */
export function stopPictures<Media>(stops: readonly JourneyStop[], media: ReadonlyMap<string, Media>): Media[] {
  const ids = new Set(stops.map((stop) => stop.pictureId ?? stop.id));
  return [...ids].flatMap((id) => media.get(id) ?? []);
}
