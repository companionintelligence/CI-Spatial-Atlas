/**
 * The phone apps' second copy of what people make. The web view's storage is real enough here to be
 * lost: localStorage is a stand-in, IndexedDB is fake-indexeddb, and the app's files are a map.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fileKey } from '../src/interop/importFile.js';
import type { KeptFile } from '../src/story/myMap.js';
import { fingerprint } from '../src/story/resume.js';
import { mount } from './mount.js';
import { storeAsBefore } from './stored-files.js';

/** The Memory of the saved sign-in, and the one of a sign-in that secure storage has not handed over yet. */
const connection = vi.hoisted(() => ({ url: undefined as string | undefined, late: undefined as string | undefined }));
vi.mock('../src/memory/auth.js', async (original) => ({
  ...await original<object>(),
  nativeMemoryUrl: () => connection.url,
  nativeConnectionUnanswered: () => connection.late !== undefined,
  restoreNativeMemoryConnection: async () => { Object.assign(connection, { url: connection.late, late: undefined }); },
}));

const MEMORY = 'https://memory.example.com/graphql?token=secret-token';
const DRAFT = 'atlas.scrapbook.v2:atlas-sample';
/** From version 0.3.4 or earlier. */
const OLD_DRAFT = 'atlas.scrapbook.v1:porto';
const DRAWN = 'atlas.drawn.v1';
const SCENES = 'atlas.scenes.v1';

class WebStorage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  key(i: number) { return [...this.values.keys()][i] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

/** The app's own files. They outlive everything the web view keeps. */
const files = new Map<string, string>();
/** Holds back the files the app hands over, for a phone that takes its time. */
let hold: Promise<void> | undefined;
const app = {
  keep: vi.fn(async ({ name, text }: { name: string; text: string }) => { files.set(name, text); }),
  kept: vi.fn(async () => ({ names: [...files.keys()] })),
  readKept: vi.fn(async ({ name }: { name: string }) => {
    if (name.startsWith('file-')) await hold;
    return { text: files.get(name)! };
  }),
  forget: vi.fn(async ({ name }: { name?: string }) => { if (name) files.delete(name); else files.clear(); }),
};

/** What the phone does when it runs low on space. */
function clearWebStorage() {
  vi.stubGlobal('localStorage', new WebStorage());
  vi.stubGlobal('sessionStorage', new WebStorage());
  vi.stubGlobal('indexedDB', new IDBFactory());
}

/** Start the app the way main.tsx does, with nothing left in memory from the last time. */
async function launch() {
  vi.resetModules();
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', page);
  const kept = await import('../src/native/keptData.js');
  const myMap = await import('../src/story/myMap.js');
  await kept.restoreKeptData();
  kept.keepData();
  return {
    ...kept,
    ...myMap,
    /** Leave the app, and wait until the copies are made. */
    async leave() {
      page.visibilityState = 'hidden';
      page.dispatchEvent(new Event('visibilitychange'));
      page.visibilityState = 'visible';
      await quiet();
    },
  };
}

/** Until nothing has asked the app for anything for a moment. Counted in turns of the event loop: a busy machine stretches time. */
async function quiet() {
  const asked = () => Object.values(app).reduce((sum, method) => sum + method.mock.calls.length, 0);
  let before = -1;
  while (before !== asked()) {
    before = asked();
    for (let turn = 0; turn < 300; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  }
}

const RIDE = { fileName: 'ride.gpx', text: '<gpx/>' };
const WALK = { fileName: 'walk.kml', text: '<kml/>' };
const TODAY = { fileName: 'today.geojson', text: '{}' };
const keyed = ({ fileName, text }: KeptFile) => ({ fileName, key: fileKey(fileName, text) });
/** The added files among the app's copies. */
const copied = () => [...files].filter(([name]) => name.startsWith('file-')).map(([, text]) => (JSON.parse(text) as KeptFile).fileName);

/** Two files and their copies, on a phone that then ran low on space. */
async function lose() {
  const before = await launch();
  await before.keepFile(RIDE);
  await before.keepFile(WALK);
  await before.leave();
  clearWebStorage();
}

beforeEach(() => {
  files.clear();
  hold = undefined;
  Object.assign(connection, { url: undefined, late: undefined });
  clearWebStorage();
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { AtlasShell: app } });
  // Atlas also makes copies every half minute. On a slow computer, those of an earlier test would come in the middle of this one.
  vi.stubGlobal('setInterval', () => 0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('when the phone clears the web view’s storage', () => {
  it('puts back the draft, the drawings, the scenes, the choice of map and the added files', async () => {
    const before = await launch();
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    localStorage.setItem(OLD_DRAFT, '{"title":"Porto"}');
    localStorage.setItem(DRAWN, '{"items":[1]}');
    localStorage.setItem(SCENES, '{"scenes":[1]}');
    localStorage.setItem('atlas.my-map', '1');
    await before.keepFile({ fileName: 'ride.gpx', text: '<gpx/>' });
    await before.keepFile({ fileName: 'walk.kml', text: '<kml/>' });
    await before.leave();

    clearWebStorage();
    const after = await launch();
    expect(localStorage.getItem(DRAFT)).toBe('{"title":"Japan"}');
    expect(localStorage.getItem(OLD_DRAFT)).toBe('{"title":"Porto"}');
    expect(localStorage.getItem(DRAWN)).toBe('{"items":[1]}');
    expect(localStorage.getItem(SCENES)).toBe('{"scenes":[1]}');
    expect(localStorage.getItem('atlas.my-map')).toBe('1');
    expect(await after.keptFiles()).toEqual([
      { fileName: 'ride.gpx', text: '<gpx/>' },
      { fileName: 'walk.kml', text: '<kml/>' },
    ]);

    // They are ordinary added files again: they can be removed, and more can follow.
    await after.dropFile(keyed(RIDE));
    await after.keepFile(TODAY);
    expect(await after.keptFiles()).toEqual([WALK, TODAY]);
  });

  it('leaves alone what was made since', async () => {
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    await (await launch()).leave();
    localStorage.setItem(DRAFT, '{"title":"Japan, again"}');
    await launch();
    expect(localStorage.getItem(DRAFT)).toBe('{"title":"Japan, again"}');
  });

  it('puts the added files back when only they were lost', async () => {
    const before = await launch();
    localStorage.setItem(DRAWN, '{"items":[1]}');
    await before.keepFile({ fileName: 'ride.gpx', text: '<gpx/>' });
    await before.leave();

    vi.stubGlobal('indexedDB', new IDBFactory());
    localStorage.setItem(DRAWN, '{"items":[1,2]}');
    const after = await launch();
    expect(await after.keptFiles()).toHaveLength(1);
    expect(localStorage.getItem(DRAWN)).toBe('{"items":[1,2]}');
  });

  it('puts back what somebody drew on a story they opened from a link', async () => {
    const shared = `story:${fingerprint('https://example.com/story.json')}`;
    localStorage.setItem(`${DRAWN}:${shared}`, '{"items":["mine"]}');
    await (await launch()).leave();
    clearWebStorage();
    await launch();
    expect(localStorage.getItem(`${DRAWN}:${shared}`)).toBe('{"items":["mine"]}');
  });

  it('gives a Memory’s drawings back only while this device is connected to it', async () => {
    connection.url = MEMORY;
    localStorage.setItem(`${DRAWN}:${MEMORY}`, '{"items":["theirs"]}');
    await (await launch()).leave();

    clearWebStorage();
    connection.url = undefined;
    await (await launch()).leave();
    expect(localStorage.length).toBe(0);

    connection.url = MEMORY;
    await launch();
    expect(localStorage.getItem(`${DRAWN}:${MEMORY}`)).toBe('{"items":["theirs"]}');
  });

  it('gives each account on a Memory its own drawings back', async () => {
    connection.url = MEMORY;
    const theirs = ['1k3x9', 'unnamed'].map((account) => [`${DRAWN}:${MEMORY} ${account}`, `{"items":["of ${account}"]}`] as const);
    for (const [key, text] of theirs) localStorage.setItem(key, text);
    await (await launch()).leave();
    expect(JSON.stringify([...files])).not.toMatch(/memory\.example|secret-token/);

    clearWebStorage();
    await launch();
    expect(theirs.map(([key]) => localStorage.getItem(key))).toEqual(theirs.map(([, text]) => text));
    expect(localStorage.length).toBe(2);
  });

  it('gives a Memory’s drawings back when the phone hands over the sign-in late, before the map opens', async () => {
    connection.url = MEMORY;
    localStorage.setItem(`${DRAWN}:${MEMORY}`, '{"items":[{"id":"old"}]}');
    await (await launch()).leave();
    clearWebStorage();

    Object.assign(connection, { url: undefined, late: MEMORY });
    const atlas = await launch();
    expect(localStorage.length).toBe(0);
    const location = new URL('capacitor://localhost/');
    vi.stubGlobal('location', location);
    vi.stubGlobal('window', { location });
    const drawings = () => localStorage.getItem(`${DRAWN}:${MEMORY}`);
    const opening = vi.fn(async () => { throw new TypeError(`${drawings()}`); });
    vi.stubGlobal('fetch', opening);
    const { useStory } = await import('../src/story/useStory.js');
    const { unmount } = mount(createElement(() => { useStory(); return null; }));
    await vi.waitFor(() => expect(opening).toHaveBeenCalled(), 10_000);
    unmount();
    await expect(opening.mock.results[0]!.value).rejects.toThrow('old');
    expect(drawings()).toBe('{"items":[{"id":"old"}]}');

    localStorage.setItem(`${DRAWN}:${MEMORY}`, '{"items":[{"id":"old"},{"id":"new"}]}');
    await atlas.leave();
    expect([...files.values()].join()).toMatch(/old.*new/);
  });

  it('knows a Memory that was approved in Companion too', async () => {
    localStorage.setItem(`${SCENES}:${MEMORY}`, '{"scenes":["theirs"]}');
    await (await launch()).leave();
    clearWebStorage();
    sessionStorage.setItem('atlas.history.grant', JSON.stringify({ approvedMemoryUrl: MEMORY }));
    await launch();
    expect(localStorage.getItem(`${SCENES}:${MEMORY}`)).toBe('{"scenes":["theirs"]}');
  });
});

describe('what is copied', () => {
  it('leaves out sign-ins, addresses and settings', async () => {
    localStorage.setItem(`${DRAWN}:${MEMORY}`, '{"items":[]}');
    localStorage.setItem('atlas.memory.address.v1', MEMORY);
    localStorage.setItem(`atlas.layers.v1:${MEMORY}`, '[]');
    localStorage.setItem('atlas.sound.v1', '1');
    sessionStorage.setItem('atlas.memory.auth', '{"accessToken":"secret-token"}');
    await (await launch()).leave();
    expect(files.size).toBe(1);
    expect(JSON.stringify([...files])).not.toMatch(/memory\.example|secret-token/);
  });

  it('follows every change, and does no work while nothing changed', async () => {
    const atlas = await launch();
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    await atlas.keepFile({ fileName: 'ride.gpx', text: '<gpx/>' });
    await atlas.leave();
    expect(app.keep).toHaveBeenCalledTimes(2);
    await atlas.leave();
    expect(app.keep).toHaveBeenCalledTimes(2);
    localStorage.setItem(DRAFT, '{"title":"Japan, again"}');
    await atlas.leave();
    expect(JSON.stringify([...files.values()])).toContain('Japan, again');
  });

  it('goes on beside the copy of a Memory that this device is not connected to', async () => {
    connection.url = MEMORY;
    localStorage.setItem(`${DRAWN}:${MEMORY}`, '{"items":["theirs"]}');
    await (await launch()).leave();
    clearWebStorage();
    connection.url = 'https://other-memory.example.com/api';
    const atlas = await launch();
    localStorage.setItem(`${DRAWN}:${connection.url}`, '{"items":["mine"]}');
    await atlas.leave();
    expect([...files.values()].join()).toMatch(/theirs.*mine/);
  });

  it('does not bring back what was deleted, or is filed under another key now', async () => {
    const atlas = await launch();
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    localStorage.setItem(DRAWN, '{"items":[1]}');
    await atlas.leave();
    localStorage.removeItem(DRAWN);
    await atlas.forgetText([DRAWN, SCENES]);
    clearWebStorage();
    await launch();
    expect([localStorage.getItem(DRAFT), localStorage.getItem(DRAWN)]).toEqual(['{"title":"Japan"}', null]);
  });

  it('does not bring back a file somebody removed', async () => {
    const atlas = await launch();
    await atlas.keepFile(RIDE);
    await atlas.keepFile(WALK);
    await atlas.leave();
    await atlas.dropFile(keyed(RIDE));
    // The copy goes at once: the phone may end the app before the next round.
    await quiet();
    expect(copied()).toEqual(['walk.kml']);
    await (await launch()).leave();
    clearWebStorage();
    expect(await (await launch()).keptFiles()).toEqual([WALK]);
  });

  it('keeps no copy of a file that somebody removes while it is copied', async () => {
    const atlas = await launch();
    await atlas.keepFile(RIDE);
    let go!: () => void;
    const slow = new Promise<void>((resolve) => { go = resolve; });
    app.keep.mockImplementationOnce(async ({ name, text }) => { await slow; files.set(name, text); });
    await atlas.leave();
    await atlas.dropFile(keyed(RIDE));
    go();
    await quiet();
    expect(files.size).toBe(0);
  });

  it('leaves alone a file that Atlas opened without, because it may be more than the phone can take', async () => {
    const atlas = await launch();
    await atlas.keepFile(RIDE);
    await atlas.leaveFilesOut();
    await atlas.keepFile(WALK);
    await atlas.leave();
    expect(copied()).toEqual(['walk.kml']);
  });

  it('skips a file too large for the bridge, and keeps the others', async () => {
    const atlas = await launch();
    await atlas.keepFile({ fileName: 'huge.geojson', text: 'x'.repeat(5_000_001) });
    await atlas.keepFile({ fileName: 'ride.gpx', text: '<gpx/>' });
    await atlas.leave();
    expect([...files.values()].join()).toContain('ride.gpx');
    expect([...files.values()].join()).not.toContain('huge.geojson');
  });
});

describe('when putting things back does not go well', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}); });

  it('waits for files that come back slowly, and keeps one that is opened meanwhile beside them', async () => {
    await lose();
    let go!: () => void;
    hold = new Promise((resolve) => { go = resolve; });
    const after = await launch();
    const listed = vi.fn();
    const list = after.keptFiles().then(listed);
    const today = after.keepFile(TODAY);
    await quiet();
    expect(listed).not.toHaveBeenCalled();
    go();
    await list;
    expect(listed).toHaveBeenCalledWith([RIDE, WALK]);
    expect(await today).toBe(true);
    await after.leave();
    expect(copied()).toEqual(['ride.gpx', 'walk.kml', 'today.geojson']);
    expect(await (await launch()).keptFiles()).toEqual([RIDE, WALK, TODAY]);
  });

  it('puts back the others now, and at the next start the one the app could not hand over', async () => {
    await lose();
    app.readKept.mockRejectedValueOnce(new Error('The copy couldn’t be read.'));
    const after = await launch();
    expect(await after.keptFiles()).toEqual([WALK]);
    await after.keepFile(TODAY);
    await after.leave();
    expect(copied()).toEqual(['ride.gpx', 'walk.kml', 'today.geojson']);

    // Also when the phone clears the storage once more before that.
    clearWebStorage();
    expect(await (await launch()).keptFiles()).toEqual([RIDE, WALK, TODAY]);
  });

  it('writes over no copy it could not read, and joins it with what was made since', async () => {
    localStorage.setItem(DRAFT, '{"title":"Japan","entries":[{"id":"a","caption":"Fuji"},{"id":"b"}],"curated":false}');
    localStorage.setItem(DRAWN, '{"v":1,"items":[{"id":"old"}]}');
    localStorage.setItem(SCENES, '{"v":1,"scenes":[{"id":"s1"}],"shows":[{"id":"x"}]}');
    localStorage.setItem('atlas.my-map', '1');
    await lose();
    app.kept.mockRejectedValueOnce(new Error('The copies couldn’t be reached.'));
    const after = await launch();
    expect(localStorage.getItem(DRAWN)).toBeNull();
    // Somebody collects a place again, without the words from before. They draw, write a scene and open a file.
    localStorage.setItem(DRAFT, '{"title":"","entries":[{"id":"a"}],"curated":false}');
    localStorage.setItem(DRAWN, '{"v":1,"items":[{"id":"new"}]}');
    localStorage.setItem(SCENES, '{"v":1,"scenes":[{"id":"s2"}],"shows":[{"id":"y"}]}');
    await after.keepFile(TODAY);
    await after.leave();
    expect(JSON.stringify([...files.values()])).toContain('Japan');

    const next = await launch();
    expect(localStorage.getItem(DRAFT)).toBe('{"title":"Japan","entries":[{"id":"b"},{"id":"a","caption":"Fuji"}],"curated":false}');
    expect(localStorage.getItem(DRAWN)).toBe('{"v":1,"items":[{"id":"old"},{"id":"new"}]}');
    expect(localStorage.getItem(SCENES)).toBe('{"v":1,"scenes":[{"id":"s1"},{"id":"s2"}],"shows":[{"id":"x"},{"id":"y"}]}');
    expect(localStorage.getItem('atlas.my-map')).toBe('1');
    expect(await next.keptFiles()).toEqual([RIDE, WALK, TODAY]);
    await next.leave();
    expect([...files.values()].join()).toContain('new');
  });

  it('puts back the rest when one drawing or scene could not be read, and that one at the next start', async () => {
    localStorage.setItem(DRAWN, '{"items":[{"id":"a"}]}');
    localStorage.setItem(SCENES, '{"scenes":[{"id":"b"}]}');
    await lose();
    app.readKept.mockRejectedValueOnce(new Error('The copy couldn’t be read.'));
    const after = await launch();
    expect([localStorage.getItem(DRAWN), localStorage.getItem(SCENES)]).toEqual([null, '{"scenes":[{"id":"b"}]}']);
    expect(await after.keptFiles()).toEqual([RIDE, WALK]);
    // The copy of the old drawing outlives a new one.
    localStorage.setItem(DRAWN, '{"items":[{"id":"c"}]}');
    await after.leave();
    await launch();
    expect(localStorage.getItem(DRAWN)).toBe('{"items":[{"id":"a"},{"id":"c"}]}');
  });

  it('does not bring back a drawing that was deleted after a start without the copies', async () => {
    localStorage.setItem(DRAWN, '{"items":[{"id":"a"},{"id":"b"}]}');
    await (await launch()).leave();
    app.kept.mockRejectedValueOnce(new Error('The copies couldn’t be reached.'));
    await launch();
    localStorage.setItem(DRAWN, '{"items":[{"id":"b"}]}');
    await launch();
    expect(localStorage.getItem(DRAWN)).toBe('{"items":[{"id":"b"}]}');
  });

  it('opens Atlas all the same when the app never answers, and asks again at the next start', async () => {
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    await lose();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    hold = new Promise(() => {});
    const after = await launch();
    expect(localStorage.getItem(DRAFT)).toBe('{"title":"Japan"}');
    const list = after.keptFiles();
    await vi.waitFor(() => expect(app.readKept).toHaveBeenLastCalledWith({ name: expect.stringMatching(/^file-/) }), 20_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await list).toEqual([]);

    app.kept.mockClear().mockReturnValueOnce(new Promise(() => {}));
    const opening = launch();
    await vi.waitFor(() => expect(app.kept).toHaveBeenCalled(), 20_000);
    await vi.advanceTimersByTimeAsync(10_000);
    await opening;
    hold = undefined;
    expect(await (await launch()).keptFiles()).toEqual([RIDE, WALK]);
  });
});

describe('after an update of the app', () => {
  it('goes on with the files and copies of the earlier builds, which counted from 1', async () => {
    await storeAsBefore(RIDE, WALK);
    files.set('file-1', JSON.stringify(RIDE));
    files.set('file-2', JSON.stringify(WALK));
    const atlas = await launch();
    expect(await atlas.keptFiles()).toEqual([RIDE, WALK]);
    await atlas.leave();
    expect(copied()).toEqual(['ride.gpx', 'walk.kml']);

    clearWebStorage();
    app.readKept.mockRejectedValueOnce(new Error('The copy couldn’t be read.'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const after = await launch();
    await after.keepFile(TODAY);
    expect(await after.keptFiles()).toEqual([WALK, TODAY]);
    // Not even now does the new file have the number of an old one.
    expect(await (await launch()).keptFiles()).toEqual([RIDE, WALK, TODAY]);
  });
});

describe('deleting everything on this device', () => {
  it('takes the copies too, and makes no new ones on the way out', async () => {
    const atlas = await launch();
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    await atlas.leave();
    expect(files.size).toBe(1);
    await atlas.forgetKeptData();
    await atlas.leave();
    expect(files.size).toBe(0);
  });

  it('waits for the file that is on its way back, and asks for no other', async () => {
    await lose();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    let go!: () => void;
    hold = new Promise((resolve) => { go = resolve; });
    const atlas = await launch();
    void atlas.keptFiles();
    await quiet();
    const deleted = vi.fn();
    const deleting = atlas.forgetKeptData().then(deleted);
    await quiet();
    expect(deleted).not.toHaveBeenCalled();
    go();
    await deleting;
    expect(app.readKept).toHaveBeenCalledOnce();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase('companion-atlas-my-map');
      request.onsuccess = () => resolve();
      request.onblocked = () => reject(new Error('A file is still open.'));
    });
    await atlas.leave();
    expect(files.size).toBe(0);
    expect(await (await launch()).keptFiles()).toEqual([]);
  });

  it('says so when the phone could not delete them', async () => {
    const atlas = await launch();
    app.forget.mockRejectedValueOnce(new Error('The copies couldn’t be deleted.'));
    await expect(atlas.forgetKeptData()).rejects.toThrow();
  });
});

describe('outside the phone apps', () => {
  it('does nothing', async () => {
    vi.stubGlobal('Capacitor', undefined);
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    const atlas = await launch();
    await atlas.forgetKeptData();
    expect(files.size).toBe(0);
    expect(app.kept).not.toHaveBeenCalled();
  });
});
