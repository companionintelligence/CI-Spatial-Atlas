/**
 * The map someone makes without an account. It lives on this device only.
 *
 * Its drawings, notes and scenes were always kept, in localStorage. This module adds the two other
 * parts: which map opens, the sample journey or theirs, and the files they added. A GPX or GeoJSON
 * file can be tens of megabytes, far more than localStorage takes, so files go to IndexedDB. What
 * is kept is the text as it was read, so a later version of Atlas reads it with its own importer.
 */
import { readItems } from '../authoring/persist.js';
import { fileKey } from '../interop/importFile.js';
import { forgetCopy } from '../native/keptData.js';
import { readScenes } from '../scenes/persist.js';
import { openingFiles } from './openingFiles.js';

const CHOICE = 'atlas.my-map';
/** The number of the newest file that stays off the map, because the person opened Atlas without its files. */
const LEFT_OUT = 'atlas.left-out';
const DB = 'companion-atlas-my-map';
const FILES = 'files';

export interface KeptFile { fileName: string; text: string }

/** Whether Atlas opens on their map. Whoever drew here before there was a choice has one. */
export function opensOnMyMap(defaultToMine = false): boolean {
  try {
    const chosen = localStorage.getItem(CHOICE);
    if (chosen !== null) return chosen === '1';
  } catch {
    return defaultToMine;
  }
  return defaultToMine || readItems(null).length > 0 || readScenes(null).scenes.length > 0;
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
      const files = request.result.createObjectStore(FILES, { autoIncrement: true });
      files.createIndex('fileName', 'fileName');
      // Count on from the time, not from 1. After the phone cleared the storage, a new file must not
      // take the number of an old one, which comes back under it from the app's copy.
      const now = Date.now();
      files.add({}, now);
      files.delete(now);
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

const leftOut = (): number => Number(localStorage.getItem(LEFT_OUT));
const onMap = (): IDBKeyRange => IDBKeyRange.lowerBound(leftOut(), true);

/** Every file kept here that goes on the map, oldest first. None when this device cannot say. */
export const keptFiles = (): Promise<KeptFile[]> =>
  inTurn(async () => {
    if (!await inFiles('readonly', (files) => files.count(onMap()))) return [];
    openingFiles();
    return inFiles<KeptFile[]>('readonly', (files) => files.getAll(onMap()));
  }).catch(() => []);

/** The kept files with this name, each with its number. */
async function named(fileName: string): Promise<[number: number, text: string][]> {
  let numbers!: IDBRequest<IDBValidKey[]>;
  const files = await inFiles<KeptFile[]>('readonly', (store) => {
    const names = store.index('fileName');
    // In the same transaction, or another tab could remove a file in between and shift them.
    numbers = names.getAllKeys(fileName);
    return names.getAll(fileName);
  });
  return files.map(({ text }, i) => [numbers.result[i] as number, text]);
}

/** Keep a file, unless it is on the map already. False when it could not be: storage is off, or full. */
export const keepFile = (file: KeptFile): Promise<boolean> =>
  inTurn(async () => {
    if ((await named(file.fileName)).some(([number, text]) => number > leftOut() && text === file.text)) return;
    openingFiles();
    await inFiles('readwrite', (files) => files.add(file));
  }).then(() => true, () => false);

/** Delete files, and then the copies a phone app made of them. */
const drop = (choose: () => Promise<number[]>): Promise<void> =>
  inTurn(async () => {
    const numbers = await choose();
    for (const number of numbers) await inFiles('readwrite', (files) => files.delete(number));
    return numbers;
  }).then((numbers) => { for (const number of numbers) forgetCopy(number); }, () => undefined);

/** Forget a file. Another one with the same name stays. */
export const dropFile = ({ fileName, key }: { fileName: string; key?: string }): Promise<void> =>
  drop(async () => (await named(fileName)).filter(([, text]) => fileKey(fileName, text) === key).map(([number]) => number));

/** Open Atlas without the files kept so far, from the next start until `putLeftOutBack`. */
export const leaveFilesOut = (): Promise<void> =>
  inTurn(async () => {
    const numbers = await inFiles('readonly', (files) => files.getAllKeys());
    localStorage.setItem(LEFT_OUT, String(numbers.at(-1) ?? 0));
  });

export const putLeftOutBack = (): void => localStorage.removeItem(LEFT_OUT);

export interface LeftOutFile { number: number; fileName: string }

/** The files Atlas opened without, oldest first. By name only, since the text of one may be what the device can't take. */
export const leftOutFiles = (): Promise<LeftOutFile[]> =>
  inTurn(async () => {
    const found: LeftOutFile[] = [];
    if (leftOut()) await inFiles('readonly', (files) => {
      const names = files.index('fileName').openKeyCursor();
      names.onsuccess = () => {
        const at = names.result;
        if (!at) return;
        const number = at.primaryKey as number;
        if (number <= leftOut()) found.push({ number, fileName: at.key as string });
        at.continue();
      };
      return names;
    });
    return found.sort((a, b) => a.number - b.number);
  }).catch(() => []);

export const dropLeftOut = (number: number): Promise<void> => drop(async () => [number]);

/**
 * Put files back that the phone cleared, under the numbers they had. Whoever asks for the files
 * waits until this is done. `read` gives undefined for a file it cannot get.
 */
export const putFilesBack = (numbers: readonly number[], read: (number: number) => Promise<KeptFile | undefined>): Promise<void> =>
  inTurn(async () => {
    const present = await inFiles('readonly', (files) => files.getAllKeys());
    for (const number of numbers.filter((n) => !present.includes(n))) {
      const file = await read(number);
      if (file) await inFiles('readwrite', (files) => files.add(file, number));
    }
  });

/** Ends when nobody reads or writes the files any more. */
export const filesSettled = (): Promise<void> => inTurn(async () => {});

/** The numbers of the files on the map, and one of them, for the copy that a phone app keeps. */
export const keptNumbers = (): Promise<number[]> =>
  inTurn(() => inFiles('readonly', (files) => files.getAllKeys(onMap()))) as Promise<number[]>;
export const keptFile = (number: number): Promise<KeptFile | undefined> =>
  inTurn(() => inFiles<KeptFile | undefined>('readonly', (files) => files.get(number)));
