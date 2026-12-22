/** What two story routes accept, checked the same way by both servers. */

import type { Scene } from './schema.js';

export interface AddMediaBody {
  sources: string[];
  reconstruct?: string;
  defaultLocation?: { lat: number; lon: number };
}

export type AddSceneBody = Partial<Scene> & { title: string };

const isObject = (body: unknown): body is Record<string, unknown> => typeof body === 'object' && body !== null;

export function isAddMediaBody(body: unknown): body is AddMediaBody {
  return isObject(body) && Array.isArray(body.sources) && body.sources.every((source) => typeof source === 'string');
}

export function isAddSceneBody(body: unknown): body is AddSceneBody {
  return isObject(body) && typeof body.title === 'string' && body.title.trim() !== '';
}
