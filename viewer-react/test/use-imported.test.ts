/** The files on someone's own map: how they are listed, kept and removed. */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importText, type ImportedFile } from '../src/interop/importFile.js';
import { useImported, type ImportedState } from '../src/interop/useImported.js';
import { keepFile, keptFiles, leaveFilesOut, leftOutFiles } from '../src/story/myMap.js';
import { AppErrorBoundary } from '../src/ui/AppStopped.js';
import { mount, settle, use, words } from './mount.js';
import { storeAsBefore } from './stored-files.js';

const ride = (title: string) => `<gpx><trk><name>${title}</name><trkseg>
  <trkpt lat="37.7" lon="-122.4"><time>2026-05-09T10:00:00Z</time></trkpt>
  <trkpt lat="37.8" lon="-122.5"><time>2026-05-09T10:05:00Z</time></trkpt></trkseg></trk></gpx>`;
const FIRST = { fileName: '2026-12-20.gpx', text: ride('first') };
const SECOND = { fileName: '2026-12-21.gpx', text: ride('second') };
const THIRD = { fileName: '京都.gpx', text: ride('third') };
const opened = ({ fileName, text }: typeof FIRST) => ({ ...importText(fileName, text), text });

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => vi.unstubAllGlobals());

/** Someone's own map. Drawing it fails on a file called `bad.gpx`. */
function openMap() {
  let files!: ImportedState;
  const Atlas = () => {
    files = useImported(true);
    if (files.files.some((file) => file.fileName === 'bad.gpx')) throw new Error('too much');
    return null;
  };
  const { page } = mount(createElement(AppErrorBoundary, null, createElement(Atlas)));
  return { page, get files() { return files; }, titles: () => files.items.map((item) => item.title) };
}
/** Longer than the usual second, for a busy machine. */
const until = (check: () => unknown) => vi.waitFor(check, 20_000);
const ready = (map: ReturnType<typeof openMap>) => until(() => expect(map.files.ready).toBe(true));

it('knows which of the opened files are in their Memory', async () => {
  const map = use(() => useImported());
  map.current().add([opened(FIRST), opened(SECOND)]);
  await settle();
  map.current().markSaved(map.current().files.slice(0, 1));
  await settle();
  expect(map.current().files.map((file) => file.saved)).toEqual([true, undefined]);
});

it('brings an uploaded photo back as a photo, not as a story named after its file', async () => {
  const photo: ImportedFile = { fileName: 'pier.jpg', format: 'media', items: [{
    id: 'pier', type: 'photo', time: '2026-05-09T10:00:00Z', position: { lat: 1, lon: 2 }, media: { url: 'https://atlas.example/pier.jpg' },
  }] };
  const map = openMap();
  await ready(map);
  map.files.add([photo]);
  await until(async () => expect(await keptFiles()).toHaveLength(1));

  const next = openMap();
  await until(() => expect(next.files.files).toHaveLength(1));
  expect(next.files.files[0]).toMatchObject(photo);
  expect(next.files.files[0]!.story).toBeUndefined();
});

it('shows every file that was kept before each had ids of its own, and none twice when it is opened again', async () => {
  await storeAsBefore(FIRST, SECOND, FIRST);
  const map = openMap();
  await ready(map);
  expect(map.titles()).toEqual(['first', 'second']);
  expect(new Set(map.files.items.map((item) => item.id)).size).toBe(2);

  map.files.add([opened(FIRST), opened(THIRD)]);
  await until(async () => expect(await keptFiles()).toEqual([FIRST, SECOND, FIRST, THIRD]));
  expect(map.titles()).toEqual(['first', 'second', 'third']);

  map.files.removeFile(map.files.files[0]!);
  await until(async () => expect(await keptFiles()).toEqual([SECOND, THIRD]));
  await until(() => expect(map.titles()).toEqual(['second', 'third']));
});

it('shows and removes two files with the same name on their own', async () => {
  const newer = { ...FIRST, text: ride('newer') };
  const map = openMap();
  await ready(map);
  map.files.add([opened(FIRST), opened(newer)]);
  await until(async () => expect(await keptFiles()).toEqual([FIRST, newer]));
  expect(map.titles()).toEqual(['first', 'newer']);
  map.files.removeFile(map.files.files[0]!);
  await until(async () => expect(await keptFiles()).toEqual([newer]));
  await until(() => expect(map.titles()).toEqual(['newer']));
});

it('removes all that is listed, and none that Atlas opened without', async () => {
  await keepFile(FIRST);
  await leaveFilesOut();
  const map = openMap();
  await ready(map);
  map.files.add([opened(SECOND), opened(THIRD)]);
  await until(async () => expect(await keptFiles()).toEqual([SECOND, THIRD]));
  map.files.files.forEach(map.files.removeFile);
  await until(async () => expect(await keptFiles()).toEqual([]));
  await until(() => expect(map.titles()).toEqual([]));
  expect(await leftOutFiles()).toMatchObject([{ fileName: FIRST.fileName }]);
});

it('leaves a file that was added while the kept ones were read on the map', async () => {
  await keepFile(FIRST);
  const map = openMap();
  map.files.add([opened(SECOND)]);
  await ready(map);
  expect(map.titles()).toEqual(['first', 'second']);
  await until(async () => expect(await keptFiles()).toHaveLength(2));
});

it('keeps a file only once Atlas has drawn it, so that one that stops Atlas is gone after a reload', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const map = openMap();
  await ready(map);
  map.files.add([opened(FIRST)]);
  await until(async () => expect(await keptFiles()).toEqual([FIRST]));
  map.files.add([opened({ fileName: 'bad.gpx', text: ride('bad') })]);
  await until(() => expect(words(map.page)).toMatch(/Atlas\s+stopped/));
  expect(await keptFiles()).toEqual([FIRST]);
});
