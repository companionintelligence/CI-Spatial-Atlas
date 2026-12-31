/**
 * A same-tab handoff from the flat editor to the WebXR app root.
 *
 * The story itself is held in IndexedDB, where a large GPX/GeoJSON document
 * fits. A small sessionStorage marker makes it available only in the tab that
 * explicitly chose View in VR; closing the tab ends the handoff. Nothing is
 * uploaded, and a different story cannot accidentally adopt these local files.
 */
import { loadStory, type Story } from '@companion-atlas/story';
import { historyDraftScope } from '../auth/historyGrant.js';
import type { ImportedFile } from '../interop/importFile.js';
import { resumeKey } from './resume.js';
import { UNNAMED } from '../auth/tokenAccount.js';
import { accountOf, memoryKey } from '../memory/account.js';
import type { MemorySource } from '../memory/client.js';
import type { StorySource } from './useStory.js';

const DB_NAME = 'companion-atlas-local-handoff';
const STORE = 'stories';
const MARKER_KEY = 'companion-atlas:local-handoff:v1';
const MAX_BYTES = 64 * 1024 * 1024;
const LIFETIME_MS = 8 * 60 * 60 * 1000;

interface Marker { id: string; scope: string; expiresAt: number }
interface StoredStory extends Marker {
  story: Story;
  /** It is a journey as somebody saved it, so it keeps its own words. */
  saved?: boolean;
  /** Files that were opened over a story. The headset has them within the story, the way back as they are. */
  files?: ImportedFile[];
}

export function localHandoffScope(baseStory: Story, source: StorySource, memory?: MemorySource | null): string {
  if (source === 'memory' && memory) {
    // All connected histories use the same story id. Never key a draft by
    // that literal alone or include an access token in a storage key.
    const account = accountOf(memory);
    // An approval that names nobody has a draft of its own.
    const approval = memory.historyScope && account === UNNAMED ? historyDraftScope() : undefined;
    return 'memory:' + resumeKey(memoryKey(memory.url), JSON.stringify([baseStory.id, approval, account]));
  }
  return `${source}:${baseStory.id}`;
}

/** The same in version 1.0.0 and earlier: an approval by itself, and everybody else at an address together. */
export const earlierHandoffScope = (url: string, approval?: string): string =>
  'memory:' + resumeKey(url, JSON.stringify(['companion-memory', approval]));

function marker(): Marker | null {
  try {
    const raw = sessionStorage.getItem(MARKER_KEY);
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return null;
    const m = value as Partial<Marker>;
    return typeof m.id === 'string' && typeof m.scope === 'string' &&
      typeof m.expiresAt === 'number' ? m as Marker : null;
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('This browser cannot store a local VR handoff.'));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open local VR storage.'));
    request.onblocked = () => reject(new Error('Local VR storage is busy in another tab.'));
  });
}

function changeRecords(change: (store: IDBObjectStore) => void): Promise<void> {
  return openDb().then((db) => new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error ?? new Error('Could not save local data for VR.')); };
    tx.onabort = () => {
      db.close();
      reject(tx.error?.name === 'QuotaExceededError' ? new Error('There is no room on this device to take the map to VR.')
        : tx.error ?? new Error('Local VR storage was interrupted.'));
    };
    change(tx.objectStore(STORE));
  }));
}

/** Delete what no headset view can open any more. The hook that loads a story runs this once at launch. */
export function dropExpiredHandoffs(): Promise<void> {
  return changeRecords((store) => {
    const cursor = store.openCursor();
    cursor.onsuccess = () => {
      const current = cursor.result;
      if (!current) return;
      if ((current.value as StoredStory).expiresAt <= Date.now()) current.delete();
      current.continue();
    };
  }).catch(() => undefined); // Without this storage there is nothing to delete.
}

function getRecord(id: string): Promise<StoredStory | null> {
  return openDb().then((db) => new Promise<StoredStory | null>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const request = tx.objectStore(STORE).get(id);
    request.onsuccess = () => { db.close(); resolve(request.result ?? null); };
    request.onerror = () => { db.close(); reject(request.error ?? new Error('Could not read local VR data.')); };
  }));
}

/** Called only when the user chooses View in VR, before navigating. */
export async function writeLocalHandoff(
  baseStory: Story, source: StorySource, story: Story, memory?: MemorySource | null,
  more: Pick<StoredStory, 'saved' | 'files'> = {},
): Promise<void> {
  const encoded = JSON.stringify(story);
  if (new Blob([encoded]).size > MAX_BYTES) {
    throw new Error('This local story exceeds the 64 MB VR handoff limit. Export or save a smaller story.');
  }
  const scope = localHandoffScope(baseStory, source, memory);
  const prior = marker();
  const next: Marker = {
    id: prior?.id ?? crypto.randomUUID(),
    scope,
    expiresAt: Date.now() + LIFETIME_MS,
  };
  // Those that went to a Memory as well: it has a pin for each of their places, and no line, area or recording.
  const files = more.files?.filter((file) => !file.error);
  await changeRecords((store) => { store.put({ ...next, ...more, files, story } satisfies StoredStory); });
  sessionStorage.setItem(MARKER_KEY, JSON.stringify(next));
}

/** Returns null when this tab has no handoff for the loaded base story. */
export async function readLocalHandoff(baseStory: Story, source: StorySource, memory?: MemorySource | null): Promise<StoredStory | null> {
  const pending = marker();
  if (!pending || pending.scope !== localHandoffScope(baseStory, source, memory)) return null;
  if (pending.expiresAt <= Date.now()) {
    sessionStorage.removeItem(MARKER_KEY);
    throw new Error('The local VR handoff expired. Open the flat Atlas and choose View in VR again.');
  }
  const record = await getRecord(pending.id);
  if (!record || record.scope !== pending.scope || record.expiresAt !== pending.expiresAt) {
    throw new Error('The local VR handoff could not be read. Open the flat Atlas and choose View in VR again.');
  }
  return { ...record, story: loadStory(record.story) };
}

/** End this tab's handoff and delete its copy. Settles whatever happens, so callers need not wait. */
export async function clearLocalHandoff(): Promise<void> {
  const pending = marker();
  if (!pending) return;
  try { sessionStorage.removeItem(MARKER_KEY); } catch { /* no marker can be read */ }
  await changeRecords((store) => { store.delete(pending.id); }).catch(() => undefined);
}
