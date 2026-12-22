/**
 * A second copy of what people make, in the phone app's own files.
 *
 * Drawings, scenes, scrapbook drafts and added files live in the web view's storage, which iOS and
 * Android may clear when the phone runs low on space. Outside the phone apps these do nothing.
 *
 * The copies never say who is signed in, or where. Web storage files the drawings and scenes of a
 * connected Memory under its address. Their copy only has a fingerprint of that, so it goes back
 * while this device is connected to that Memory.
 */
import { nativeMemoryUrl } from '../memory/auth.js';
import type { KeptFile } from '../story/myMap.js';
import { nativePlugin } from './bridge.js';

/** The part of the AtlasShell plugin that keeps the copies. ./atlasShell.ts has the rest. */
interface Copies {
  keep(copy: { name: string; text: string }): Promise<void>;
  kept(): Promise<{ names: string[] }>;
  readKept(copy: { name: string }): Promise<{ text: string }>;
  /** Deletes the copy with this name, or every copy and what the web view saved of other servers. */
  forget(copy: { name?: string }): Promise<void>;
}

const copies = () => nativePlugin<Copies>('AtlasShell');

const COPY_EVERY_MS = 30_000;

/**
 * The longest file that is copied, in characters. The bridge to the app takes text in one piece
 * and holds it several times over, so a longer one could end the app on a phone with little memory.
 * It stays in the web view's storage alone.
 */
const LONGEST_FILE = 5_000_000;

/** What people make, among the keys of localStorage. The others are settings and connections. */
const MADE = /^atlas\.((scrapbook|drawn|scenes)\.v1(:|$)|my-map$)/;
/** The ones filed under the address of a Memory. */
const ADDRESSED = /^atlas\.(drawn|scenes)\.v1:(?!sample$)/;

let keeping = false;
let copying: Promise<unknown> = Promise.resolve();

/**
 * Put back what the web view's storage has lost, and nothing else. Runs before the first render,
 * after the saved connection is back. Rejects when it could not finish: `keepData` must not follow
 * then, because it would copy an emptied storage over the good copy.
 */
export async function restoreKeptData(): Promise<void> {
  const app = copies();
  if (!app) return;
  const { names } = await app.kept();
  const read = async <T>(name: string): Promise<T> => JSON.parse((await app.readKept({ name })).text) as T;

  const present = new Set(storedKeys().map(nameOf));
  const addressed = connectedMemories().flatMap((url) => [`atlas.drawn.v1:${url}`, `atlas.scenes.v1:${url}`]);
  for (const name of names.filter((n) => n.startsWith('text-') && !present.has(n))) {
    const { key = addressed.find((k) => nameOf(k) === name), text } = await read<{ key?: string; text: string }>(name);
    if (key && localStorage.getItem(key) === null) localStorage.setItem(key, text);
  }

  const files = names.filter((n) => n.startsWith('file-'));
  if (!files.length || await inFiles('readonly', (store) => store.count())) return;
  const lost: { id: number; file: KeptFile }[] = [];
  for (const name of files) lost.push({ id: idOf(name), file: await read<KeptFile>(name) });
  // Reading the list has myMap.ts make its database, where that is gone too.
  await (await import('../story/myMap.js')).keptFiles();
  const added = await inFiles('readwrite', (store) => lost.map(({ id, file }) => store.add(file, id)).at(-1)!);
  if (added === undefined) throw new Error('There is no database to put the added files in.');
}

/** Copy what people make from now on. */
export function keepData(): void {
  const app = copies();
  if (!app || keeping) return;
  keeping = true;
  const copiedText = new Map<string, string>();
  let copiedFiles: Set<string> | undefined;

  const copy = () => {
    if (!keeping) return;
    copying = copying.then(async () => {
      copiedFiles ??= new Set((await app.kept()).names.filter((n) => n.startsWith('file-')));
      await copyText(app, copiedText);
      await copyFiles(app, copiedFiles);
    }).catch((error: unknown) => {
      console.warn('[atlas] could not copy what was made. The next round tries again.', error);
    });
  };
  // Leaving is the last chance for a while: the phone may end an app it cannot see.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') copy(); });
  setInterval(copy, COPY_EVERY_MS);
}

/** Delete the copy, and make no more until Atlas starts again. For "Delete everything on this device". */
export async function forgetKeptData(): Promise<void> {
  keeping = false;
  await copying;
  await copies()?.forget({});
}

async function copyText(app: Copies, copied: Map<string, string>): Promise<void> {
  for (const key of storedKeys()) {
    const text = localStorage.getItem(key);
    if (text === null || copied.get(key) === text) continue;
    await app.keep({ name: nameOf(key), text: JSON.stringify(ADDRESSED.test(key) ? { text } : { key, text }) });
    copied.set(key, text);
  }
}

/** An added file never changes, so each is copied once, and its copy goes when the file does. */
async function copyFiles(app: Copies, copied: Set<string>): Promise<void> {
  const ids = await inFiles('readonly', (store) => store.getAllKeys());
  if (!ids) return;
  const present = ids.map((id) => `file-${id}`);
  for (const name of [...copied].filter((n) => !present.includes(n))) {
    await app.forget({ name });
    copied.delete(name);
  }
  for (const name of present.filter((n) => !copied.has(n))) {
    const file = await inFiles<KeptFile | undefined>('readonly', (store) => store.get(idOf(name)));
    if (!file) continue;
    if (file.text.length <= LONGEST_FILE) await app.keep({ name, text: JSON.stringify(file) });
    copied.add(name);
  }
}

const storedKeys = (): string[] =>
  Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((key) => MADE.test(key));

/** Where this device is signed in, by either of the two ways to connect. */
function connectedMemories(): string[] {
  const grant = JSON.parse(sessionStorage.getItem('atlas.history.grant') ?? 'null') as { approvedMemoryUrl?: string } | null;
  return [nativeMemoryUrl(), grant?.approvedMemoryUrl].filter((url) => url !== undefined);
}

/** The name of a key's copy. A fingerprint, because a key can hold an address. */
function nameOf(key: string): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (const char of key) {
    a = Math.imul(a ^ char.codePointAt(0)!, 0x01000193);
    b = Math.imul(b, 33) ^ char.codePointAt(0)!;
  }
  return `text-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** The added file's key in the database, out of the name of its copy. */
const idOf = (name: string): number => Number(name.slice('file-'.length));

/**
 * Work on the added files that story/myMap.ts keeps. Undefined while there is no database: that
 * module makes it, with what it needs inside.
 */
function inFiles<T>(mode: IDBTransactionMode, work: (files: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('companion-atlas-my-map');
    request.onupgradeneeded = () => { request.transaction!.abort(); };
    request.onerror = () => {
      if (request.error?.name === 'AbortError') resolve(undefined);
      else reject(request.error);
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('files', mode);
      const done = work(tx.objectStore('files'));
      tx.oncomplete = () => { db.close(); resolve(done.result); };
      tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
