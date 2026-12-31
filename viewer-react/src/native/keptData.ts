/**
 * A second copy of what people make, in the phone app's own files.
 *
 * Drawings, scenes, scrapbook drafts and added files live in the web view's storage, which iOS and
 * Android may clear when the phone runs low on space. Outside the phone apps these do nothing.
 *
 * The copies never say who is signed in, or where. Web storage files the drawings and scenes of a
 * connected Memory under its address and the account there. Their copy only has a fingerprint of
 * each, so it goes back while this device is connected to that Memory, to the account that made them.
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

/** How long to wait for the app to hand over a copy. */
const ANSWER_MS = 10_000;

/**
 * The longest file that is copied, in characters. The bridge to the app takes text in one piece
 * and holds it several times over, so a longer one could end the app on a phone with little memory.
 * It stays in the web view's storage alone.
 */
const LONGEST_FILE = 5_000_000;

/** What people make, among the keys of localStorage. The others are settings and connections. */
const MADE = /^atlas\.((scrapbook\.v[12]|drawn\.v1|scenes\.v1)(:|$)|my-map$)/;
/**
 * The ones filed under the address of a Memory, and the account there (memory/account.ts), which version 1.0.0 and
 * earlier left out. A shared story has a fingerprint for its address already.
 */
const ADDRESSED = /^atlas\.(?:drawn|scenes)\.v1:(?!sample$|story:).*?(?: (?<account>\w+))?$/;

/**
 * In localStorage after a start that could not read every copy of text: the names of those that are
 * in order. The next start joins each of the others with what Atlas has stored under its name since.
 */
const IN_ORDER = 'atlas.copies-in-order';

let keeping = false;
let copying: Promise<unknown> = Promise.resolve();
/** The names in `IN_ORDER`, or undefined when all are. No other copy is written over. */
let inOrder: Set<string> | undefined;
let askNoMore = false;

/**
 * Put back what the web view's storage has lost, and nothing else. Runs before the first render,
 * after the saved connection is back, and ends when the text is back: Atlas saves what it shows, so
 * it must not start on an emptied store. The added files may take longer. story/myMap.ts has
 * whoever asks for them wait. A copy that cannot be read stays, and the next start tries again.
 */
export async function restoreKeptData(): Promise<void> {
  const app = copies();
  if (!app) return;
  const names = await ask(() => app.kept()).then((kept) => kept.names, warn);
  await restoreText(app, names);

  const { putFilesBack } = await import('../story/myMap.js');
  const numbers = (names ?? []).filter((n) => n.startsWith('file-')).map((n) => Number(n.slice('file-'.length)));
  void putFilesBack(numbers, (number) => read<KeptFile>(app, `file-${number}`).catch(warn)).catch(warn);
}

/** @param names Undefined when the app could not say which copies it has. */
async function restoreText(app: Copies, names: string[] | undefined): Promise<void> {
  const connected = connectedMemories();
  /** The key that has this name, among those of the Memories that this device is connected to. */
  const addressed = (name: string, account?: string) => connected
    .map((url) => (account ? `${url} ${account}` : url))
    .flatMap((scope) => [`atlas.drawn.v1:${scope}`, `atlas.scenes.v1:${scope}`])
    .find((key) => nameOf(key) === name);
  const unfinished = localStorage.getItem(IN_ORDER);
  const fine = new Set(unfinished === null ? storedKeys().map(nameOf) : JSON.parse(unfinished) as string[]);
  let all = names !== undefined;
  for (const name of (names ?? []).filter((n) => n.startsWith('text-') && !fine.has(n))) {
    try {
      const { account, text, key = addressed(name, account) } = await read<{ key?: string; account?: string; text: string }>(app, name);
      if (!key) continue; // It belongs to a Memory that this device is not connected to.
      const since = localStorage.getItem(key);
      localStorage.setItem(key, since ? JSON.stringify(together(JSON.parse(text), JSON.parse(since))) : text);
      fine.add(name);
    } catch (error) {
      warn(error);
      all = false;
    }
  }
  inOrder = all ? undefined : fine;
  if (all) localStorage.removeItem(IN_ORDER);
  else localStorage.setItem(IN_ORDER, JSON.stringify([...fine]));
}

/** What was made before the phone cleared the storage, and what was made while the copy could not be read. */
export function together(before: unknown, since: unknown): unknown {
  if (Array.isArray(before) && Array.isArray(since)) {
    const idOf = (one: { id?: unknown } | null) => one?.id ?? JSON.stringify(one);
    const were = new Map(before.map((one) => [idOf(one), one]));
    const ids = new Set(since.map(idOf));
    // Somebody may have collected a place again without the words that they had written about it.
    return [...before.filter((one) => !ids.has(idOf(one))),
      ...since.map((one) => (one?.id ? { ...were.get(one.id), ...one } : one))];
  }
  if (before && since && typeof before === 'object' && typeof since === 'object') {
    const old = before as Record<string, unknown>;
    const now = since as Record<string, unknown>;
    return Object.fromEntries(Object.keys({ ...old, ...now }).map((key) => [key, together(old[key], now[key])]));
  }
  return since || before;
}

const read = async <T>(app: Copies, name: string): Promise<T> =>
  JSON.parse((await ask(() => app.readKept({ name }))).text) as T;

/** An app that does not answer is asked no more: Atlas must not wait for it again and again. */
function ask<T>(call: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const silent = () => { askNoMore = true; reject(new Error('The app did not answer.')); };
    if (askNoMore) return silent();
    const timer = setTimeout(silent, ANSWER_MS);
    call().then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

const warn = (error: unknown): undefined => {
  console.warn('[atlas] could not put back all that was kept on this device. The next start tries again.', error);
};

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

/** Delete the copy of an added file, because somebody removed the file. */
export function forgetCopy(number: number): void {
  // After the round that may be copying it.
  copying = copying.then(() => copies()?.forget({ name: `file-${number}` })).catch((error: unknown) => {
    console.warn('[atlas] could not delete the copy of a file that was removed', error);
  });
}

/** Delete the copies of what was stored under these keys, because it is deleted there or has another key now. */
export async function forgetText(keys: readonly string[]): Promise<void> {
  // After the round that may be copying it.
  const gone = copying.then(() => Promise.all(keys.map((key) => copies()?.forget({ name: nameOf(key) }))));
  copying = gone.catch(() => undefined);
  await gone;
}

/** Delete the copy, and make no more until Atlas starts again. For "Delete everything on this device". */
export async function forgetKeptData(): Promise<void> {
  keeping = false;
  askNoMore = true;
  await copying;
  // The files may still be on their way back, and an open database can't be deleted.
  await (await import('../story/myMap.js')).filesSettled();
  await copies()?.forget({});
}

async function copyText(app: Copies, copied: Map<string, string>): Promise<void> {
  for (const key of storedKeys()) {
    const text = localStorage.getItem(key);
    if (text === null || copied.get(key) === text || inOrder?.has(nameOf(key)) === false) continue;
    const addressed = ADDRESSED.exec(key);
    await app.keep({ name: nameOf(key), text: JSON.stringify(addressed ? { account: addressed.groups!.account, text } : { key, text }) });
    copied.set(key, text);
  }
}

/**
 * An added file never changes, so each is copied once. A copy goes when somebody removes its file, and
 * only then: a file that is missing here may be one that the phone cleared.
 */
async function copyFiles(app: Copies, copied: Set<string>): Promise<void> {
  const { keptFile, keptNumbers } = await import('../story/myMap.js');
  for (const number of await keptNumbers()) {
    const name = `file-${number}`;
    if (copied.has(name)) continue;
    const file = await keptFile(number);
    if (file && file.text.length <= LONGEST_FILE) await app.keep({ name, text: JSON.stringify(file) });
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
