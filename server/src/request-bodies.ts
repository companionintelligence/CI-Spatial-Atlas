/** What the story routes accept, checked the same way by both servers. */

import type { Scene } from './schema.js';

/** Fastify's own limit, which the Worker keeps as well. */
export const MAX_JSON_BYTES = 1024 * 1024;
/** A list shows the titles of a hundred stories to anybody who asks. */
export const MAX_TITLE = 300;
export const MAX_DESCRIPTION = 10_000;

export interface CreateStoryBody {
  title: string;
  description?: string;
}

export interface AddMediaBody {
  sources: string[];
  reconstruct?: string;
  defaultLocation?: { lat: number; lon: number };
}

export type AddSceneBody = Partial<Scene> & { title: string };

const isObject = (body: unknown): body is Record<string, unknown> => typeof body === 'object' && body !== null;

export function isCreateStoryBody(body: unknown): body is CreateStoryBody {
  return (
    isObject(body) &&
    typeof body.title === 'string' && body.title.trim() !== '' && body.title.length <= MAX_TITLE &&
    (body.description === undefined || (typeof body.description === 'string' && body.description.length <= MAX_DESCRIPTION))
  );
}

export function isAddMediaBody(body: unknown): body is AddMediaBody {
  return isObject(body) && Array.isArray(body.sources) && body.sources.every((source) => typeof source === 'string');
}

export function isAddSceneBody(body: unknown): body is AddSceneBody {
  return isObject(body) && typeof body.title === 'string' && body.title.trim() !== '';
}
