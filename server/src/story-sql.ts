/** The SQL that D1 (store-d1.ts) and the container's own file (store-sqlite.ts) share. */

import { STORY_PAGE, type StoryListQuery } from './store.js';

export const STORY_OWNER = `json_extract(doc, '$.access.oidcSubject')`;
export const STORY_VISIBILITY = `json_extract(doc, '$.access.visibility')`;

/** A `StorySummary`, read out of the document so that a list never loads whole stories. */
const STORY_SUMMARY = `id, json_extract(doc, '$.title') AS title, json_array_length(doc, '$.scenes') AS scenes,
  updated_at AS updatedAt, ${STORY_VISIBILITY} AS visibility, ${STORY_OWNER} AS owner`;

/** `StoryStore.listStories` as one statement and the values it takes. */
export function listStoriesSql({ reader, after }: StoryListQuery = {}): { sql: string; values: string[] } {
  const where: string[] = [];
  const values: string[] = [];
  if (reader !== undefined) {
    where.push(`(${STORY_VISIBILITY} = 'public' OR ${STORY_OWNER} = ?)`);
    values.push(reader);
  }
  if (after) {
    where.push('(updated_at, id) < (?, ?)');
    values.push(after.updatedAt, after.id);
  }
  const filter = where.length > 0 ? `WHERE ${where.join(' AND ')} ` : '';
  return { sql: `SELECT ${STORY_SUMMARY} FROM stories ${filter}ORDER BY updated_at DESC, id DESC LIMIT ${STORY_PAGE}`, values };
}
