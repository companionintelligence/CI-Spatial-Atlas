/**
 * What somebody made here for a Memory: drawings, scenes, map layers and a scrapbook draft. Each account on that
 * Memory has its own (memory/account.ts), and nobody sees, or saves as theirs, what another one made.
 *
 * Version 1.0.0 and earlier filed it under the address of the Memory alone, so nothing says who made that. It stays
 * where it is, out of sight, until an account says that it is theirs (ui/EarlierWork.tsx).
 */
import type { Story } from '@companion-atlas/story';
import { approvedConnection, historyDraftScope } from '../auth/historyGrant.js';
import { keyFor as drawnKey, readItems } from '../authoring/persist.js';
import { keyFor as layersKey, readLayers } from '../layers/store.js';
import { memoryKey, workScope } from '../memory/account.js';
import { directConnection } from '../memory/auth.js';
import type { MemorySource } from '../memory/client.js';
import { forgetText, together } from '../native/keptData.js';
import { keyFor as scenesKey, readScenes } from '../scenes/persist.js';
import { keyFor as bookKey, oldKeyFor as oldBookKey, readBook } from '../scrapbook/book.js';
import { earlierHandoffScope, localHandoffScope } from './localHandoff.js';

export interface Work { drawings: number; scenes: number; layers: number; scrapbook: boolean }

/** The scopes that one person's work is under. The scrapbook has its own. */
interface Place { work: string; draft: string }

const placeOf = (memory: MemorySource): Place | null => {
  const work = workScope(memory);
  return work === null ? null : { work, draft: localHandoffScope({ id: 'companion-memory' } as Story, 'memory', memory) };
};
const earlierPlace = (url: string): Place => ({ work: url, draft: earlierHandoffScope(url) });

const draftKeysOf = ({ draft }: Pick<Place, 'draft'>): string[] => [bookKey(draft), oldBookKey(draft)];
const keysOf = ({ work, draft }: Place): string[] => [drawnKey(work), scenesKey(work), layersKey(work), ...draftKeysOf({ draft })];
/** Says that an account answered no. */
const ANSWER = 'atlas.not-mine.v1:';
const answerKey = ({ work }: Place) => ANSWER + work;

function read(key: string): string | null {
  try { return localStorage.getItem(key); }
  catch { return null; /* The storage is blocked, so nothing is kept there. */ }
}

function parsed(text: string | null): unknown {
  try { return JSON.parse(text ?? 'null'); }
  catch { return null; }
}

/** What is at `place`, without what is at `but` as well. Null when that is nothing. */
function workAt(place: Place, but?: Place): Work | null {
  type Things = readonly { id: string }[];
  const count = (things: Things, known: Things = []) => things.filter(({ id }) => !known.some((one) => one.id === id)).length;
  // `readLayers` would copy those of the signed-out map to an account without any. They count for nobody.
  const layersOf = (scope: string | null) => (read(layersKey(scope)) === null ? [] : readLayers(scope));
  const drawings = count(readItems(place.work), but && readItems(but.work));
  const scenes = count(readScenes(place.work).scenes, but && readScenes(but.work).scenes);
  const layers = count(layersOf(place.work), [...layersOf(null), ...(but ? layersOf(but.work) : [])]);
  const [book, known] = [readBook(place.draft), but && readBook(but.draft)];
  // Of version 0.3.4 and earlier. Atlas has not opened that draft since when there is no other.
  const old = (read(bookKey(place.draft)) === null ? parsed(read(oldBookKey(place.draft))) : null) as { title?: string; memoryIds?: unknown[] } | null;
  const scrapbook = count(book.entries, known?.entries) > 0 || (book.title !== '' && book.title !== known?.title)
    || !!old?.title || !!old?.memoryIds?.length;
  return drawings || scenes || layers || scrapbook ? { drawings, scenes, layers, scrapbook } : null;
}

/** "3 drawings, 1 scene and a scrapbook draft" */
export function inWords({ drawings, scenes, layers, scrapbook }: Work): string {
  const some = (count: number, one: string) => (count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : []);
  return [
    ...some(drawings, 'drawing'), ...some(scenes, 'scene'), ...some(layers, 'map layer'), ...(scrapbook ? ['a scrapbook draft'] : []),
  ].join(', ').replace(/, ([^,]*)$/, ' and $1');
}

/** What an earlier version kept for this Memory, for an account that has not said yet whether it is theirs. */
export function earlierWork(memory: MemorySource): Work | null {
  const own = placeOf(memory);
  return own && read(answerKey(own)) === null ? workAt(earlierPlace(memory.url), own) : null;
}

/** The account said no. That holds until somebody disconnects from this Memory. */
export function leaveEarlierWork(memory: MemorySource): void {
  try { localStorage.setItem(answerKey(placeOf(memory)!), '1'); }
  catch { /* No room, so Atlas asks again at the next start. */ }
}

/** Files what is at `from` at `to`, beside what is there already. False when there was no room for all of it: the rest stays. */
async function move<P extends Pick<Place, 'draft'>>(from: P, to: P, keysAt: (place: P) => string[]): Promise<boolean> {
  const keys = keysAt(from);
  try {
    for (const [i, now] of keysAt(to).entries()) {
      const text = read(keys[i]!);
      if (text === null) continue;
      // The scrapbook notes what it took from a draft of version 0.3.4, with the scope of that.
      const before = text.replaceAll(`"${from.draft}/`, `"${to.draft}/`);
      const since = read(now);
      localStorage.setItem(now, since === null ? before : JSON.stringify(together(parsed(before), parsed(since))));
      localStorage.removeItem(keys[i]!);
    }
  } catch { return false; }
  // Or a phone would put them back at the next start.
  await forgetText(keys).catch((error: unknown) => console.warn('[atlas] could not delete the copies of what has moved', error));
  return true;
}

/** The account said yes. False when this device had no room for all of it. */
export async function takeEarlierWork(memory: MemorySource): Promise<boolean> {
  const [own, earlier] = [placeOf(memory)!, earlierPlace(memory.url)];
  // So far the account has only the layers of the signed-out map. It had them then too, and may have removed a few.
  if (read(layersKey(earlier.work)) !== null && !workAt(own)?.layers) localStorage.removeItem(layersKey(own.work));
  return move(earlier, own, keysOf);
}

/** Version 1.0.0 filed the scrapbook of an approval under that approval, so it is certain whose that one is. */
export async function takeApprovedDraft(memory: MemorySource): Promise<void> {
  const [own, approval] = [placeOf(memory), historyDraftScope()];
  if (own && approval) await move({ draft: earlierHandoffScope(memory.url, approval) }, own, draftKeysOf);
}

/** All that this page is signed in to. The Memory at `url` can also go by a session that the browser keeps. */
export function connections(url?: string): MemorySource[] {
  const signedIn = [approvedConnection(), directConnection()].filter((memory) => memory !== null);
  const known = !url || signedIn.some((memory) => memoryKey(memory.url) === memoryKey(url));
  return known ? signedIn : [...signedIn, { url }];
}

/** What these accounts have on this device. */
export function workFor(memories: readonly MemorySource[]): Work | null {
  const works = memories.map(placeOf).flatMap((place) => (place && workAt(place)) || []);
  return works.length ? works.reduce((all, work) => ({
    drawings: all.drawings + work.drawings, scenes: all.scenes + work.scenes,
    layers: all.layers + work.layers, scrapbook: all.scrapbook || work.scrapbook,
  })) : null;
}

export async function deleteWork(memories: readonly MemorySource[]): Promise<void> {
  const keys = memories.map(placeOf).flatMap((place) => (place ? keysOf(place) : []));
  for (const key of keys) localStorage.removeItem(key);
  await forgetText(keys);
}

/** Ask everybody who connects to one of these Memories again whose the earlier work is. */
export function forgetAnswers(memories: readonly MemorySource[]): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
    for (const { url } of memories) {
      for (const key of keys) if (key.startsWith(`${ANSWER}${memoryKey(url)} `)) localStorage.removeItem(key);
    }
  } catch { /* The storage is blocked, so there is no answer either. */ }
}
