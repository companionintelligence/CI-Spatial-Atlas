/**
 * What a reader gets to see of stories: the list, and one document.
 *
 * Shared by the REST API, the MCP tools and the Worker, so all three draw the
 * same line between a story's owner and everyone else.
 */

import { canList, canWrite, type AuthContext } from './auth.js';
import type { Story } from './schema.js';
import type { StoryListQuery, StoryStore } from './store.js';

/**
 * One page of the stories this reader may list, the latest change first.
 *
 * `after` asks for the next page. It is `<updatedAt>,<id>` of the last story on
 * this one.
 */
export async function listStoriesFor(reader: AuthContext, store: StoryStore, after: unknown) {
  const everyone = reader.scopes.includes('*');
  const stories = await store.listStories({ reader: everyone ? undefined : reader.subject, after: cursor(after) });
  return stories
    .filter((s) => canList(s.access?.visibility, s.access?.oidcSubject, reader))
    .map((s) => ({ id: s.id, title: s.title, scenes: s.scenes.length, updatedAt: s.updatedAt }));
}

function cursor(after: unknown): StoryListQuery['after'] {
  const [updatedAt, id] = String(after ?? '').split(',');
  return updatedAt && id ? { updatedAt, id } : undefined;
}

/**
 * The story as this reader may see it. Whoever may edit it gets the whole
 * document. Everyone else gets it without the owner's account id, and without
 * the camera data that came with a photo.
 */
export function storyFor(reader: AuthContext, story: Story): Story {
  const owner = story.access?.oidcSubject;
  if (canWrite(owner, reader)) return story;

  return {
    ...story,
    author: story.author === owner ? undefined : story.author,
    access: story.access && { visibility: story.access.visibility },
    media: story.media.map(({ exif: _exif, ...item }) => item),
  };
}
