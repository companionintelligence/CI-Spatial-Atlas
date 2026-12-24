/**
 * Deleting for good: one story, or everything kept for one account.
 *
 * Both servers call these, the container over S3 and the Worker over R2. Files
 * go before rows. If the object store fails half way, the story is still there
 * to try again with; the other way round, its photos would stay behind with
 * nothing left that points at them.
 */

import { keyBelongsTo, uploadFolders, uploadKeysIn, type ObjectStore } from './object-store.js';
import type { Story } from './schema.js';
import type { StoryStore } from './store.js';

/** The part of an object store that deleting needs, or null when there is none. */
export type UploadFiles = Pick<ObjectStore, 'list' | 'delete'> | null;

/** Delete a story, with the uploads its owner used nowhere else. */
export async function eraseStory(store: StoryStore, files: UploadFiles, story: Story): Promise<void> {
  const owner = story.access?.oidcSubject;
  const uploads = owner ? uploadKeysIn(story).filter((key) => keyBelongsTo(key, owner)) : [];

  if (files && owner && uploads.length > 0) {
    const others = (await store.storiesOwnedBy(owner)).filter((other) => other.id !== story.id);
    const stillUsed = new Set(uploadKeysIn(others));
    await files.delete(uploads.filter((key) => !stillUsed.has(key)));
  }
  await store.deleteStory(story.id);
}

/** Delete an account's uploads, stories and jobs. */
export async function eraseAccount(store: StoryStore, files: UploadFiles, subject: string): Promise<void> {
  if (files) {
    for (const folder of uploadFolders(subject)) await files.delete(await files.list(folder));
  }
  await store.deleteAccount(subject);
}
