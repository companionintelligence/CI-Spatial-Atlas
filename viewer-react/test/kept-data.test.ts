/**
 * The phone apps' second copy of what people make. The web view's storage is real enough here to be
 * lost: localStorage is a stand-in, IndexedDB is fake-indexeddb, and the app's files are a map.
 */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const connection = vi.hoisted(() => ({ url: undefined as string | undefined }));
vi.mock('../src/memory/auth.js', () => ({ nativeMemoryUrl: () => connection.url }));

const MEMORY = 'https://memory.example.com/graphql?token=secret-token';
const DRAFT = 'atlas.scrapbook.v1:atlas-sample';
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
const app = {
  keep: vi.fn(async ({ name, text }: { name: string; text: string }) => { files.set(name, text); }),
  kept: vi.fn(async () => ({ names: [...files.keys()] })),
  readKept: vi.fn(async ({ name }: { name: string }) => ({ text: files.get(name)! })),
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

/** Until nothing has asked the app for anything for a moment. */
async function quiet() {
  const asked = () => Object.values(app).reduce((sum, method) => sum + method.mock.calls.length, 0);
  let before = -1;
  while (before !== asked()) {
    before = asked();
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

beforeEach(() => {
  files.clear();
  connection.url = undefined;
  clearWebStorage();
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { AtlasShell: app } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('when the phone clears the web view’s storage', () => {
  it('puts back the draft, the drawings, the scenes, the choice of map and the added files', async () => {
    const before = await launch();
    localStorage.setItem(DRAFT, '{"title":"Japan"}');
    localStorage.setItem(DRAWN, '{"items":[1]}');
    localStorage.setItem(SCENES, '{"scenes":[1]}');
    localStorage.setItem('atlas.my-map', '1');
    await before.keepFile({ fileName: 'ride.gpx', text: '<gpx/>' });
    await before.keepFile({ fileName: 'walk.kml', text: '<kml/>' });
    await before.leave();

    clearWebStorage();
    const after = await launch();
    expect(localStorage.getItem(DRAFT)).toBe('{"title":"Japan"}');
    expect(localStorage.getItem(DRAWN)).toBe('{"items":[1]}');
    expect(localStorage.getItem(SCENES)).toBe('{"scenes":[1]}');
    expect(localStorage.getItem('atlas.my-map')).toBe('1');
    expect(await after.keptFiles()).toEqual([
      { fileName: 'ride.gpx', text: '<gpx/>' },
      { fileName: 'walk.kml', text: '<kml/>' },
    ]);

    // They are ordinary added files again: they can be removed, and more can follow.
    await after.dropFile('ride.gpx');
    await after.keepFile({ fileName: 'new.geojson', text: '{}' });
    expect((await after.keptFiles()).map((file) => file.fileName)).toEqual(['walk.kml', 'new.geojson']);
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

  it('does not bring back a file somebody removed', async () => {
    const atlas = await launch();
    await atlas.keepFile({ fileName: 'ride.gpx', text: '<gpx/>' });
    await atlas.keepFile({ fileName: 'walk.kml', text: '<kml/>' });
    await atlas.leave();
    await atlas.dropFile('ride.gpx');
    await atlas.leave();
    expect(files.size).toBe(1);
    await (await launch()).leave();
    clearWebStorage();
    expect((await (await launch()).keptFiles()).map((file) => file.fileName)).toEqual(['walk.kml']);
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

describe('when the copies cannot be read', () => {
  it('fails, so that nothing is copied over them', async () => {
    app.kept.mockRejectedValueOnce(new Error('The copies couldn’t be read.'));
    await expect(launch()).rejects.toThrow();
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
