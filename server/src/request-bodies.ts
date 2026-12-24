/**
 * What the story routes accept, checked the same way by both servers. The MCP tools take their times and
 * sources from the same schemas.
 *
 * The viewer refuses a whole story for one part that it cannot read, and no route takes a part out again.
 * So what goes into a story is checked with the schemas that the viewer opens it with.
 */

import { GeoPoint, MediaItem, Scene as ViewerScene, Visibility } from '@companion-atlas/story';
import { z } from 'zod';

import { Iso8601, type Scene } from './schema.js';

/** Fastify's own limit, which the Worker keeps as well. */
export const MAX_JSON_BYTES = 1024 * 1024;
/** A list shows the titles of a hundred stories to anybody who asks. */
export const MAX_TITLE = 300;
export const MAX_DESCRIPTION = 10_000;

/** A photo or video for a story: its address, or a memory the way `atlas_query_memory` gives it. */
export const MediaSource = z.union(
  [
    z.string(),
    MediaItem.pick({
      uri: true, kind: true, thumbnailUri: true, caption: true, timeEstimated: true, location: true, sourceMemoryId: true,
    })
      .partial({ kind: true })
      .extend({ capturedAt: Iso8601.optional() }),
  ],
  { error: 'must be an address, or { uri, kind: "image" or "video", location: { lat, lon }, capturedAt: an ISO-8601 time }' },
);
export type MediaSource = z.infer<typeof MediaSource>;

const DefaultLocation = GeoPoint.nullish();

const SceneTime = z.union([
  Iso8601,
  z.object({ at: Iso8601, start: Iso8601, end: Iso8601, stop: Iso8601 }).partial().refine((time) => time.at || time.start),
]);
/** What the routes keep of a scene, except its title and media, which `isAddSceneBody` looks at itself. */
const AddScene = ViewerScene.pick({ narrative: true, camera: true }).extend({
  time: SceneTime.optional(),
  transition: ViewerScene.shape.transition.nullable(),
});

const Publish = z.object({ visibility: Visibility.nullish() });

export interface CreateStoryBody {
  title: string;
  description?: string;
}

export interface AddMediaBody {
  sources: MediaSource[];
  reconstruct?: string;
  defaultLocation?: { lat: number; lon: number } | null;
}

export type AddSceneBody = Partial<Scene> & { title: string };

export interface PublishBody {
  visibility?: Visibility | null;
  notify?: unknown;
}

const isObject = (body: unknown): body is Record<string, unknown> => typeof body === 'object' && body !== null;

export function isCreateStoryBody(body: unknown): body is CreateStoryBody {
  return (
    isObject(body) &&
    typeof body.title === 'string' && body.title.trim() !== '' && body.title.length <= MAX_TITLE &&
    (body.description === undefined || (typeof body.description === 'string' && body.description.length <= MAX_DESCRIPTION))
  );
}

/** Stops at the first one that is wrong. zod describes every one of them, which takes half a gigabyte for a
 *  body within the limit. */
const isListOf = (schema: z.ZodType, list: unknown) =>
  Array.isArray(list) && list.every((item) => schema.safeParse(item).success);

export function isAddMediaBody(body: unknown): body is AddMediaBody {
  return isObject(body) && isListOf(MediaSource, body.sources) && DefaultLocation.safeParse(body.defaultLocation).success;
}

export function isAddSceneBody(body: unknown): body is AddSceneBody {
  return (
    isObject(body) &&
    typeof body.title === 'string' && body.title.trim() !== '' &&
    (body.mediaIds === undefined || isListOf(z.string(), body.mediaIds)) &&
    AddScene.safeParse(body).success
  );
}

/** The JSON in a body that came as a text, which is how `fetch` sends it when nobody names the type. */
export function parseText(text: string): unknown {
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** No body at all asks for the usual, an unlisted story. */
export function isPublishBody(body: unknown): body is PublishBody | null | undefined {
  return body == null || Publish.safeParse(body).success;
}
