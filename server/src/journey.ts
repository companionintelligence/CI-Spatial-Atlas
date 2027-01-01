/**
 * The stops of a journey from Companion Memory as scenes of a story: the `atlas_add_journey` MCP tool. Which memories
 * make a stop and which are folded into one is `journeyStops` in the story schema, the same as in the viewer.
 */

import type { JourneyStop } from '@companion-atlas/story';

import type { MediaItem, Scene, Story } from './schema.js';

/** The scenes that are made here, one for each stop, by the id of the memory that stands for it. */
export const stopSceneId = (stop: Pick<JourneyStop, 'id'>): string => `scene_stop_${stop.id.replace(/^mem:/, '')}`;

/** The id that Memory gives the memory, as a `MediaItem` has it in `sourceMemoryId`. */
const memoryIdOf = (id: string): string => id.replace(/^mem:/, '');

/**
 * The story with a scene for each stop that it has no scene for yet, in time order after those it has. Each shows its
 * picture: its own photo or video, or the first one taken during its visit. A picture that the story has already is
 * shown again but not added twice.
 *
 * @param pictures What `ingest` made of the photos and videos of the stops, each with its `sourceMemoryId`.
 */
export function withJourney(story: Pick<Story, 'scenes' | 'media'>, stops: readonly JourneyStop[], pictures: readonly MediaItem[]): Pick<Story, 'scenes' | 'media'> {
  const scenesThere = new Set(story.scenes.map(({ id }) => id));
  const mediaThere = new Map(story.media.flatMap((item) => (item.sourceMemoryId ? [[item.sourceMemoryId, item.id] as const] : [])));
  const fresh = new Map(pictures.flatMap((item) => (item.sourceMemoryId ? [[item.sourceMemoryId, item] as const] : [])));
  const added: MediaItem[] = [];
  const scenes = stops.filter((stop) => !scenesThere.has(stopSceneId(stop))).map((stop, i): Scene => {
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
