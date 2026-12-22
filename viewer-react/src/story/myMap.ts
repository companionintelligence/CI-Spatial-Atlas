/**
 * The map someone makes without an account. It lives on this device only.
 *
 * Its drawings, notes and scenes were always kept, in localStorage. This module adds the two other
 * parts: which map opens, the sample journey or theirs, and the files they added. A GPX or GeoJSON
 * file can be tens of megabytes, far more than localStorage takes, so files go to IndexedDB. What
 * is kept is the text as it was read, so a later version of Atlas reads it with its own importer.
 */
import { readItems } from '../authoring/persist.js';
import { readScenes } from '../scenes/persist.js';

const CHOICE = 'atlas.my-map';
const DB = 'companion-atlas-my-map';
const FILES = 'files';

export interface KeptFile { fileName: string; text: string }

/** Whether Atlas opens on their map. Whoever drew here before there was a choice has one. */
export function opensOnMyMap(): boolean {
  try {
    const chosen = localStorage.getItem(CHOICE);
    if (chosen !== null) return chosen === '1';
  } catch {
    return false;
  }
  return readItems(null).length > 0 || readScenes(null).scenes.length > 0;
}

export function rememberMyMap(open: boolean): void {
  try {
    localStorage.setItem(CHOICE, open ? '1' : '0');
  } catch {
    // Storage is refused: the choice lasts until Atlas closes.
  }
  // Ask the browser not to clear this map when the disk runs low. It may say no.
  if (open) void globalThis.navigator?.storage?.persist?.().catch(() => false);
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(FILES, { autoIncrement: true }).createIndex('fileName', 'fileName');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function inFiles<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(FILES, mode);
      const request = work(tx.objectStore(FILES));
      // A write counts once the transaction commits. That is where a full disk fails it.
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// One at a time and in order, so that removing a file still being written removes it.
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = queue.then(work);
  queue = done.catch(() => undefined);
  return done;
}

/** Every file kept here, oldest first. None when this device cannot say. */
export const keptFiles = (): Promise<KeptFile[]> =>
  inTurn(() => inFiles<KeptFile[]>('readonly', (files) => files.getAll())).catch(() => []);

/** Keep a file. False when it could not be: storage is off, or full. */
export const keepFile = (file: KeptFile): Promise<boolean> =>
  inTurn(() => inFiles('readwrite', (files) => files.add(file))).then(() => true, () => false);

/** Forget every kept file with this name. */
export const dropFile = (fileName: string): Promise<void> =>
  inTurn(async () => {
    const keys = await inFiles('readonly', (files) => files.index('fileName').getAllKeys(fileName));
    for (const key of keys) await inFiles('readwrite', (files) => files.delete(key));
  }).catch(() => undefined);

export const dropAllFiles = (): Promise<void> =>
  inTurn(() => inFiles('readwrite', (files) => files.clear())).catch(() => undefined);
