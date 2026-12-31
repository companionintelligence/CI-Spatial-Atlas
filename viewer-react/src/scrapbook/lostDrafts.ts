/**
 * The scrapbooks that version 1.0.0 and earlier filed under one approval in Companion. Each approval has a random id,
 * so after the next one the last scrapbook was still on the device, and no screen could open it.
 *
 * Nothing in a draft says whose it is, and two people can share a device. But Memory gives each memory an id that
 * nothing else has, and returns it to its owner alone. So a draft is theirs when their Memory has just returned a
 * memory in it. All others stay where they are, out of sight.
 *
 * Versions 0.3.1 to 0.3.4 did not note which places came from a file, so Memory must return all the memories in their
 * drafts. That leaves one rare case: a draft with no memory of its writer's own, only places from a journey that
 * somebody else exported, opens for that person when they approve on this device.
 */
import type { Story } from '@companion-atlas/story';
import type { MemorySource } from '../memory/client.js';
import { localHandoffScope } from '../story/localHandoff.js';
import { rememberedMemoryUrl } from '../story/rememberedMemory.js';
import { resumeKey } from '../story/resume.js';
import { keyFor, oldKeyFor, readBook, readOlder, withDraft } from './book.js';

/** What follows `start` in the names of all that is kept on this device. */
const after = (start: string): string[] => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!)
  .flatMap((key) => (key.startsWith(start) ? [key.slice(start.length)] : []));

/** The drafts that somebody made with an approval. */
function ofApprovals(story: Story, memory: MemorySource): string[] {
  // Those of a sign-in with an address are not lost: it opens them again. The map layers are filed under that address
  // too, with the account after a space where each account has its own. The headset view has no layers, so the address
  // that Atlas remembers counts as well.
  const signIns = new Set([memory.url, rememberedMemoryUrl() ?? '', ...after('atlas.layers.v1:')].map((place) => {
    const [address, ...account] = place.split(' ');
    return `memory:${resumeKey(address!, JSON.stringify([story.id, null, ...account]))}`;
  }));
  return [...new Set([keyFor(''), oldKeyFor('')].flatMap(after))]
    .filter((scope) => scope.startsWith('memory:atlas.position.v1.') && !signIns.has(scope));
}

/**
 * Whether it is an id as Memory gives them out: "event:" and a UUID, in base64. One from a server that only counts can
 * be in the drafts of two people.
 */
function isUnique(id: string): boolean {
  try { return /^event:[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(atob(id.slice('mem:'.length))); }
  catch { return false; }
}

/**
 * Moves the drafts that are theirs into the scrapbook that opens with this story.
 *
 * @param story What Memory returned just now, and nothing else.
 */
export function takeLostDrafts(story: Story, memory: MemorySource): void {
  const theirs = new Set([...story.media ?? [], ...story.items ?? []].map(({ id }) => id).filter(isUnique));
  try {
    const own = localHandoffScope(story, 'memory', memory);
    for (const scope of ofApprovals(story, memory).filter((one) => one !== own)) {
      // Version 1.0.0 took what version 0.3.4 had there into a draft of its own.
      const older = localStorage.getItem(keyFor(scope)) === null;
      const [key, draft] = older ? [oldKeyFor(scope), readOlder(scope)] : [keyFor(scope), readBook(scope)];
      const memories = draft.entries.filter(({ id }) => id.startsWith('mem:'));
      const known = memories.filter(({ id }) => theirs.has(id));
      // In version 0.3.4, the places of a journey opened as a file had the ids of its owner's memories. So there, one
      // memory proves nothing.
      if (!known.length || (older && known.length < memories.length)) continue;
      localStorage.setItem(keyFor(own), JSON.stringify(withDraft(readBook(own), draft)));
      // Emptied, not removed: a phone puts back a draft that is gone (native/keptData.ts).
      localStorage.setItem(key, '{}');
    }
  } catch { /* The storage is full, or not allowed. The next start finds what is left. */ }
}
