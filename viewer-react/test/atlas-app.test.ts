/**
 * The whole app, with stand-ins for the globe and for the parts that ask a page for more than the nodes of
 * mount.ts have. Atlas can be used before the globe is ready, and before the files that this device keeps are
 * back. Whoever has opened something by then goes on with it, and nothing leaves Atlas without those files.
 */
import * as Cesium from 'cesium'; // Before the stand-ins for a page, which it would take for a real one.
import { readFileSync } from 'node:fs';
import { loadStory, type Story } from '@companion-atlas/story';
import { createElement, useEffect, useLayoutEffect, useState } from 'react';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { markerEvent, startFakeMemory, type FakeMemoryServer } from './memory-server.js';
import { all, click, mount, settle, words } from './mount.js';
import { standInGlobe } from './standInGlobe.js';

const WALK = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="37.8" lon="-122.5">
  <time>2026-05-16T15:00:00Z</time><name>Baker Beach</name></wpt></gpx>`;
const LAKE = WALK.replace('37.8', '39.1').replace('-122.5', '-120').replace('05-16', '06-20').replace('Baker Beach', 'Lake Tahoe');
/** What "Download story" of the scrapbook writes: a story of scenes, without a place of its own. */
const JOURNEY = JSON.stringify({ schema: 'companion.atlas/story@1', id: 'trip', title: 'Three days in Lisbon',
  provenance: { source: 'companion-atlas' }, scenes: [
  { id: 'sb-1', title: 'Belem', time: '2026-04-05T17:00:00Z', camera: { location: { lat: 38.69, lon: -9.21 }, pitch: -40, range: 2600 } },
  { id: 'sb-2', title: 'Alfama', time: '2026-04-06T17:00:00Z', camera: { location: { lat: 38.71, lon: -9.13 }, pitch: -40, range: 2600 } },
] });
/** Somebody's story, opened from a link. */
const LINKED = JSON.stringify({ schema: 'companion.atlas/story@1', id: 'porto', title: 'Porto', scenes: [], items: [
  { id: 'ribeira', type: 'marker', title: 'Ribeira', time: { at: '2026-04-05T17:00:00Z' }, position: { lat: 41.14, lon: -8.61 } },
  { id: 'foz', type: 'marker', title: 'Foz do Douro', time: { at: '2026-04-06T17:00:00Z' }, position: { lat: 41.15, lon: -8.67 } },
] });
/** A story that begins with a title, which shows no place. */
const JAPAN = JSON.stringify({ schema: 'companion.atlas/story@1', id: 'japan', title: 'Three days in Japan', items: [], scenes: [
  { id: 'title', title: 'The beginning', narrative: 'A short story.', time: '2026-04-01T00:00:00Z' },
  { id: 'tokyo', title: 'Shibuya', time: '2026-04-02T03:00:00Z', camera: { location: { lat: 35.66, lon: 139.7 }, range: 4000, pitch: -45 } },
  { id: 'kyoto', title: 'Gion', time: '2026-04-03T03:00:00Z', camera: { location: { lat: 35, lon: 135.78 }, range: 4000, pitch: -45 } },
] });
type Files = { fileName: string; text: string }[];
let bringBack!: (files: Files) => void;
/** Atlas goes on without the globe, which frames the map here as a globe would. */
let globeOff!: () => void;
/** The globe itself. */
let globeOn!: () => void;
let globe!: ReturnType<typeof standInGlobe>;
/** Runs each time that Atlas has drawn itself, before its effects. */
let whenDrawn: (() => void) | undefined;
/** What Atlas has drawn is with the globe. */
let hasGlobe = false;
/** The memory of an alert that somebody taps. A phone tells Atlas once there is a globe. */
let alertAbout: string | undefined;
/** What the time bar is given. */
let bar!: {
  model: { memories: { id: string; title: string; timeMs: number }[] }; currentMs: number; playing: boolean; playbackRate: number;
  onScrub: (ms: number) => void; onScrubEnd: (ms: number) => void; onStep: (dir: 1 | -1) => void; onPlaybackRate: (rate: number) => void;
  onTogglePlay: () => void;
};
/** "Show my location" is on, and this is where they are. */
let locate!: (at: { lat: number; lon: number }) => void;
/** Somebody taps an alert about a memory while Atlas is open. */
let tapAlert!: (id: string) => void;
/** Opens a journey that is saved in a Memory. */
let openSaved!: (story: object) => void;
/** The file that they saved last. */
let saved!: Blob;
/** Somebody looks up a place, and picks it. */
let lookUp!: (place: object) => void;
/** The area of the map that is kept for use without the internet. */
let savedArea: { lat: number; lon: number; radiusKm: number; levels: object[] } | null = null;
/** Hands over what was open before VR. */
let handBack!: (handed: object) => void;
vi.mock('../src/story/myMap.js', async (actual) => ({
  ...await actual<object>(), keptFiles: () => new Promise((resolve) => { bringBack = resolve; }), keepFile: async () => true,
}));
vi.mock('../src/renderers/CesiumStoryViewer.js', () => ({
  CesiumStoryViewer: ({ onGlobeStatus, onViewer, sceneMode }: {
    onGlobeStatus: (status: string) => void; onViewer: (viewer: object) => void; sceneMode: '3d' | '2d' | 'columbus';
  }) => {
    const [viewer, setViewer] = useState<typeof globe | null>(null);
    useEffect(() => {
      globeOff = () => onGlobeStatus('off');
      globeOn = () => {
        globe = standInGlobe();
        onViewer(globe);
        setViewer(globe);
      };
    }, []);
    useEffect(() => viewer?.project(sceneMode), [viewer, sceneMode]);
    useLayoutEffect(() => whenDrawn?.());
    return null;
  },
}));
vi.mock('../src/renderers/fitAllCamera.js', async (actual) => ({
  ...await actual<object>(), fitAllCamera: (viewer: typeof globe) => viewer.fit(),
}));
vi.mock('../src/offline/maps.js', async (actual) => ({ ...await actual<object>(), savedMap: () => savedArea }));
vi.mock('../src/renderers/orbitalLight.js', () => ({ mountOrbitalLight: () => () => {} }));
vi.mock('../src/ui/creditHeight.js', () => ({ watchCreditHeight: () => undefined }));
vi.mock('../src/ui/GlobeControls.js', () => ({ GlobeControls: () => null }));
vi.mock('../src/ui/Overlays.js', () => ({ PlaceChip: () => null, ScrapbookFrames: () => null }));
vi.mock('../src/authoring/useAuthoring.js', async (actual) => {
  const { useAuthoring } = await actual<{ useAuthoring: (viewer: null, options: object) => object }>();
  return { ...await actual<object>(), useAuthoring: (_: unknown, options: object) => useAuthoring(null, options) };
});
vi.mock('../src/interop/MemorySections.js', async (actual) => ({
  ...await actual<object>(),
  MemoryImportSection: ({ onOpenStory }: { onOpenStory: typeof openSaved }) => { openSaved = onOpenStory; return null; },
}));
vi.mock('../src/ui/CommandPalette.js', () => ({
  CommandPalette: ({ onSelectPlace }: { onSelectPlace: typeof lookUp }) => { lookUp = onSelectPlace; return null; },
}));
vi.mock('../src/ui/Backdrop.js', () => ({ Starfield: () => null }));
vi.mock('../src/ui/TimeMachine.js', () => ({ TimeMachine: (props: typeof bar) => { bar = props; return null; } }));
vi.mock('../src/interop/exportFile.js', async (actual) => ({ ...await actual<object>(), downloadBlob: (file: Blob) => { saved = file; } }));
vi.mock('../src/story/localHandoff.js', async (actual) => ({
  ...await actual<object>(), readLocalHandoff: () => new Promise((resolve) => { handBack = resolve; }),
}));
vi.mock('../src/location/useDeviceLocation.js', async (actual) => ({
  ...await actual<object>(),
  useDeviceLocation: ({ viewer, onAlertOpened, onFirstFix }: {
    viewer: object | null; onAlertOpened: (id: string) => void; onFirstFix: typeof locate;
  }) => {
    const [position, setPosition] = useState<object | null>(null);
    hasGlobe = !!viewer;
    locate = (at) => { setPosition(at); onFirstFix(at); };
    tapAlert = onAlertOpened;
    useEffect(() => {
      if (!alertAbout || !viewer && !whatItSays().includes(OFF)) return;
      onAlertOpened(alertAbout);
      alertAbout = undefined;
    });
    return { locating: position !== null, nearby: false, position, note: null, toggleLocating() {}, toggleNearby() {} };
  },
}));

const element = (): Record<string, unknown> => ({
  addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, append() {}, remove() {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, dataset: {}, style: { setProperty() {}, removeProperty() {} },
  querySelector: () => null, querySelectorAll: () => [], contains: () => false, getContext: () => null, closest: () => null, click() {},
});
class Observer { observe() {} disconnect() {} }
const kept = new Map<string, string>();
const storage = {
  getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => { kept.set(name, value); },
  removeItem: (name: string) => { kept.delete(name); }, key: (i: number) => [...kept.keys()][i] ?? null, get length() { return kept.size; },
};
const { setItem } = storage;
/** The device has no room for the scrapbook, until the next test. */
const noRoom = () => {
  storage.setItem = (name, value) => { if (name.startsWith('atlas.scrapbook')) throw new Error('full'); setItem(name, value); };
};
const page = new EventTarget();
const at = (url: string) => vi.stubGlobal('location', new URL(url, 'https://localhost/'));
const STORY = readFileSync(new URL('../public/stories/world-postcards.json', import.meta.url), 'utf8');
const online = globalThis.fetch;
for (const [name, value] of Object.entries({
  window: globalThis, self: globalThis, location: new URL('https://localhost/'), localStorage: storage, sessionStorage: storage,
  history: { replaceState: (_: unknown, __: string, url: string) => at(url), state: null }, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
  requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16), cancelAnimationFrame: clearTimeout,
  MutationObserver: Observer, ResizeObserver: Observer, IntersectionObserver: Observer,
  document: Object.assign(new EventTarget(), element(), {
    visibilityState: 'visible', body: element(), head: element(), documentElement: element(), createElement: element,
  }),
  fetch: async (what: unknown, init?: RequestInit) => {
    if (String(what).startsWith('http://127.0.0.1:')) return online(String(what), init);
    if (String(what).includes('world-postcards.json')) return new Response(STORY);
    if (String(what).includes('porto.json')) return new Response(LINKED);
    if (String(what).includes('my-map.json')) return new Response(LINKED.replace('"porto"', '"local-imports"'));
    if (String(what).includes('japan.json')) return new Response(JAPAN);
    throw new TypeError('Failed to fetch');
  },
})) vi.stubGlobal(name, value);
const { AtlasApp } = await import('../src/AtlasApp.js');
const { importText } = await import('../src/interop/importFile.js');
const { fingerprint } = await import('../src/story/resume.js');

beforeEach(() => { kept.clear(); storage.setItem = setItem; whenDrawn = alertAbout = undefined; at('/'); });
afterAll(() => vi.unstubAllGlobals());

const until = (check: () => void) => vi.waitFor(check, { timeout: 30_000 });
const LOADING = 'Loading your files…';
const OFF = 'The map is off.';
const PANEL = 'Take data out';
let whatItSays: () => string;
const drop = (name: string, text: string) => page.dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), {
  dataTransfer: { types: ['Files'], files: [new File([text], name)] },
}));

/** The sample, before there is a globe. Or their own map with its files, for somebody who was there last. */
async function start(files?: Files) {
  const app = mount(createElement(AtlasApp));
  const says = whatItSays = () => words(app.page);
  const button = (name: string) => all(app.page, 'button').find((b) => (b.props['aria-label'] ?? words(b).trim()).startsWith(name));
  const press = async (name: string) => { await until(() => expect(button(name), name).toBeDefined()); click(button(name)!); await settle(); };
  /** What is open: the card of a memory, the list, a photo. */
  const open = () => ['aside', 'section', 'div'].flatMap((type) => all(app.page, type))
    .flatMap((node) => /^atlas-(inspector|journal|lightbox)\b/.exec(String(node.props.className))?.[1] ?? []);
  const tap = (row: string) => click(all(app.page, 'button').find((b) => !b.props['aria-label'] && words(b).includes(row))!);
  const pick = async (row: string) => { tap(row); await settle(); };
  /** The globe is there, or Atlas goes on without it, which opens the map in the same way. What happens `meanwhile`
   *  comes when Atlas has drawn that, and the effects of it are still to run: 15 ms here, and 150 on a phone. Or it
   *  comes with a later `drawing`. */
  const globe = async (meanwhile?: () => void, drawing = 1) => {
    let happened = false;
    let drawings = 0;
    if (meanwhile) whenDrawn = () => {
      if (happened || !says().includes(OFF) || (drawings += 1) < drawing) return;
      happened = true;
      queueMicrotask(meanwhile);
      // React makes way for others when drawing has taken 5 ms.
      for (const from = performance.now(); performance.now() - from < 20;);
    };
    globeOff();
    await until(() => expect(says()).toContain(OFF));
    for (let i = 0; i < 5; i += 1) await settle();
    expect(happened).toBe(!!meanwhile);
  };
  await until(() => {
    if (files) bringBack(files);
    expect(button('Memories')).toBeDefined();
  });
  return { ...app, says, button, press, tap, pick, open, globe };
}

it.each(['android', 'ios', 'web'])('scopes the Android WebView layer fix on %s', async (platform) => {
  const previous = Reflect.get(globalThis, 'Capacitor');
  vi.stubGlobal('Capacitor', { isNativePlatform: () => platform !== 'web', getPlatform: () => platform });
  try {
    const app = await start();
    try {
      const shell = all(app.page, 'div').find(node => node.props.className === 'atlas-app');
      expect(shell).toBeDefined();
      expect(shell!.props['data-android-webview']).toBe(platform === 'android' ? true : undefined);
    } finally { app.unmount(); }
  } finally { vi.stubGlobal('Capacitor', previous); }
});

/** Goes from the sample to the person's own map, whose files are still out. */
async function ownMap() {
  const app = await start();
  await app.press('Start my own map');
  expect(app.says()).toContain(LOADING);
  return app;
}

it('keeps the open panel when the globe and the files come, and exports nothing before', async () => {
  const { says, button, press, unmount } = await ownMap();
  await press('Open a file');
  expect(says()).toContain(PANEL);
  globeOff();
  await until(() => expect(says()).toContain(OFF));
  await settle();
  expect(says()).toContain(PANEL);
  expect(says()).toContain(LOADING);
  expect(button('Export story JSON')!.props.disabled).toBe(true);
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(says()).not.toContain(LOADING));
  await settle();
  expect(says()).toMatch(/walk\.gpx[^]*Take data out/);
  expect(button('Export story JSON')!.props.disabled).toBe(false);
  unmount();
}, 120_000);

it('does not call the scrapbook empty before the files are there', async () => {
  const { says, press, unmount } = await ownMap();
  globeOff();
  await until(() => expect(says()).toContain(OFF));
  await press('Scrapbook');
  expect(says()).not.toContain('On this device'); // The title, which says the same.
  expect(says()).toContain(LOADING);
  expect(says()).not.toContain('Select a moment');
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(says()).toContain('Select a moment'));
  await settle();
  expect(says()).toContain('Select a moment');
  unmount();
}, 120_000);

it('has the scrapbooks that version 0.3.4 kept for the files, with the ids that places had then', async () => {
  const draft = (scope: string, id: string, text: string) => kept.set(`atlas.scrapbook.v1:${scope}`,
    JSON.stringify({ title: '', visibility: 'private', memoryIds: [id], captions: [{ id, text }], curated: false, travel: [] }));
  draft('local-imports', 'walk_wpt_0', 'So much fog.');
  draft('trip', 'sb-2', 'Sardines at noon.');
  const { says, button, press, unmount } = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(words(button('Scrapbook')!)).toBe('Scrapbook 1'));
  drop('lisbon.story.json', JOURNEY);
  await until(() => expect(words(button('Scrapbook')!)).toBe('Scrapbook 2'));
  await press('Scrapbook');
  expect(says()).toMatch(/Alfama[^]*Baker Beach/);
  unmount();
}, 120_000);

it('keeps what somebody collected when a newer version of the file takes the place of the one it is from', async () => {
  const { says, button, press, pick, unmount } = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK.replace('</gpx>', `${LAKE.slice(LAKE.indexOf('<wpt'), LAKE.indexOf('</gpx>'))}</gpx>`) }]);
  await until(() => expect(says()).not.toContain(LOADING));
  for (const place of ['Baker Beach', 'Lake Tahoe']) {
    await press('Memories');
    await pick(place);
    await press('Save');
  }
  expect(words(button('Scrapbook')!)).toBe('Scrapbook 2');
  drop('walk.gpx', WALK);
  await settle();
  // Baker Beach is the same in both, and on the map once.
  await until(async () => {
    if (!says().includes(PANEL)) await press('Import & export');
    expect(says().match(/walk\.gpx/g)).toHaveLength(2);
  });
  expect(bar.model.memories).toHaveLength(2);
  await press('Remove walk.gpx'); // The first of the two, which is the older one.
  await until(() => expect(bar.model.memories).toHaveLength(1));
  await press('Scrapbook');
  expect(button('Remove Baker Beach')).toBeDefined();
  expect(says()).toMatch(/1\s+more\s+memory is\s+not on the map[^]*Lake Tahoe/);
  await press('Remove it from the scrapbook');
  expect(says()).not.toContain('not on the map');
  expect(button('Remove Baker Beach')).toBeDefined();
  await press('Undo');
  // First what is on the map goes, then the rest.
  await press('Clear');
  expect(button('Remove Baker Beach')).toBeUndefined();
  expect(says()).toMatch(/1\s+memory is\s+not on the map[^]*Lake Tahoe/);
  await press('Clear');
  expect(says()).not.toContain('not on the map');
  expect(button('Undo')).toBeDefined();
  unmount();
}, 120_000);

it('has the scrapbook of a story from a link, and of a place that a scene stands for', async () => {
  const draft = (scope: string, id: string, text: string) =>
    kept.set(`atlas.scrapbook.v1:${scope}`, JSON.stringify({ memoryIds: [id], captions: [{ id, text }] }));
  draft('porto', 'ribeira', 'So much rain.');
  draft('local-imports', 'river', 'So wide.');
  at('/?story=/stories/porto.json');
  let app = await start();
  await until(() => expect(words(app.button('Scrapbook')!)).toBe('Scrapbook 1'));
  await app.press('Scrapbook');
  expect(app.button('Remove Ribeira')).toBeDefined();
  app.unmount();

  // Somebody's own map behind a link is not the one that is on this device.
  draft('local-imports', 'ribeira', 'Mine.');
  at('/?story=/stories/my-map.json');
  app = await start();
  await until(() => expect(bar.model.memories).toHaveLength(2));
  expect(words(app.button('Scrapbook')!)).toBe('Scrapbook');
  app.unmount();
  draft('local-imports', 'river', 'So wide.');

  at('/');
  const time = '2026-05-01T10:00:00Z';
  app = await ownMap();
  bringBack([{ fileName: 'douro.json', text: JSON.stringify({
    schema: 'companion.atlas/story@1', id: 'douro', title: 'Douro',
    items: [{ id: 'river', type: 'marker', title: 'The river', time, position: { lat: 41, lon: -8 } }],
    scenes: [{ id: 'walk', title: 'By the river', time, itemIds: ['river'], camera: { location: { lat: 41, lon: -8 } } }],
  }) }]);
  await until(() => expect(words(app.button('Scrapbook')!)).toBe('Scrapbook 1'));
  await app.press('Scrapbook');
  expect(app.button('Remove By the river')).toBeDefined();
  app.unmount();
}, 120_000);

it('clears the scenes of the journey first where nothing else is on the map, and says when the device is full', async () => {
  kept.set('atlas.scenes.v1', JSON.stringify({ v: 1, adoptedFrom: null, scenes: [
    { id: 'atlas-scene-3f9a2c01', title: 'The bridge', time: '2026-05-18T10:00:00Z', camera: { location: { lat: 38.7, lon: -122 } } },
  ] }));
  kept.set('atlas.scrapbook.v2:local-imports', JSON.stringify({ entries: [
    { id: 'lake_wpt_0-abc', caption: 'So blue.', from: { name: 'lake.gpx/wpt_0', title: 'Lake Tahoe', lat: 39.1, lon: -120 } },
  ] }));
  // What they made is on their own map, so that Atlas opens it.
  const { says, button, press, page: atlas, unmount } = await start([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(says()).not.toContain(LOADING));
  await press('Scrapbook');
  const scene = () => all(atlas, 'label').find((label) => words(label).includes('The bridge'))!;
  const [box] = all(scene(), 'input');
  (box!.props.onChange as () => void)();
  await until(() => expect(says()).toMatch(/1\s+scene\s+will play as part of this journey/));
  await press('Clear');
  expect(says()).toMatch(/Unchecked scenes still save[^]*The scrapbook was cleared/);
  expect(says()).toMatch(/1\s+memory is\s+not on the map[^]*So blue\./);

  noRoom();
  await press('Clear');
  expect(says()).not.toContain('So blue.');
  expect(says()).toContain('Not everything could be kept on this device.');
  expect(button('Undo')).toBeDefined();
  unmount();
}, 120_000);

it('shows in their scenes what is in the file by now, and takes that along in a story file', async () => {
  // From version 0.3.4, which gave the place this id.
  kept.set('atlas.scenes.v1', JSON.stringify({ v: 1, adoptedFrom: null, scenes: [{ id: 'atlas-scene-1', title: 'The fog', itemIds: ['walk_wpt_0'] }] }));
  const { says, press, unmount } = await start([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(says()).not.toContain(LOADING));
  await press('Scrapbook');
  await press('Download story file');
  const { items, scenes } = JSON.parse(await saved.text());
  expect(scenes).toMatchObject([{ title: 'The fog', itemIds: [items[0].id] }]);
  unmount();
}, 120_000);

it('leaves a layer with an access key out of both story files, and says so beside the buttons', async () => {
  const layer = (name: string, query = '') => ({ id: name, name, url: `https://tiles.example/{z}/{x}/{y}.png${query}`, format: 'xyz' });
  kept.set('atlas.layers.v1', JSON.stringify({ v: 1, layers: [layer('Streets'), layer('Satellite', '?key=SECRET')] }));
  kept.set('atlas.scenes.v1', JSON.stringify({ v: 1, adoptedFrom: null, scenes: [{ id: 'atlas-scene-1', title: 'The fog' }] }));
  const app = await start([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(app.says()).not.toContain(LOADING));
  const told = 'The story file goes without the layer “Satellite”. Its address has an access key';
  await app.press('Scrapbook');
  expect(app.says()).toContain(told);
  await app.press('Download story file');
  const files = [await saved.text(), JSON.stringify(await exportedStory(app))];
  expect(app.says()).toContain(told);
  for (const file of files) {
    expect(file).not.toContain('SECRET');
    expect((JSON.parse(file) as Story).layers!.map(({ name }) => name)).toEqual(['Streets']);
  }
  app.unmount();
}, 120_000);

it('leaves the stop at home out of the journey file and the export and keeps it out until somebody puts it back', async () => {
  // A made-up home and a pier six kilometres away.
  const memory = await startFakeMemory({
    events: [markerEvent(1, { title: 'Sofa' }), markerEvent(5, { title: 'Pier' })],
    knownPlaces: [{ id: 'kp-home', kind: 'home', label: null, coordinates: { lat: 37.71, lng: -122.49 } }],
  });
  const stops = async () => (JSON.parse(await saved.text()) as Story).scenes.map(({ title }) => title);
  try {
    at(`/?memory=${encodeURIComponent(memory.url)}`);
    let app = await start();
    for (const place of ['Sofa', 'Pier']) {
      await app.press('Memories');
      await app.pick(place);
      await app.press('Save');
    }
    await app.press('Scrapbook');
    await until(() => expect(app.says()).toContain('1 stop at Home is left out.'));
    await app.press('Download story file');
    expect(await stops()).toEqual(['Pier']);
    expect(await saved.text()).not.toMatch(/Sofa|37\.71,|"lat":37\.71\b/);
    // On the globe and in the scrapbook it is still there.
    expect(app.button('Remove Sofa')).toBeDefined();

    await app.press('Put back');
    await until(() => expect(app.says()).toContain('1 stop at Home is put back.'));
    await app.press('Download story file');
    expect(await stops()).toEqual(['Sofa', 'Pier']);
    app.unmount();

    // The next time it is still put back, until somebody leaves it out again.
    app = await start();
    await app.press('Scrapbook');
    await until(() => expect(app.says()).toContain('1 stop at Home is put back.'));
    await app.press('Leave out');
    await until(() => expect(app.says()).toContain('1 stop at Home is left out.'));
    app.unmount();
  } finally { await memory.close(); }
}, 120_000);

it('names a journey that it exports after the stops that are left', async () => {
  const memory = await startFakeMemory({
    events: [markerEvent(1, { title: 'Sofa' }), markerEvent(5, { title: 'Pier' })],
    knownPlaces: [{ id: 'kp-home', kind: 'home', label: null, coordinates: { lat: 37.71, lng: -122.49 } }],
  });
  try {
    at(`/?memory=${encodeURIComponent(memory.url)}`);
    const app = await start();
    for (const place of ['Sofa', 'Pier']) {
      await app.press('Memories');
      await app.pick(place);
      await app.press('Save');
    }
    await app.press('Scrapbook');
    await until(() => expect(app.says()).toContain('1 stop at Home is left out.'));
    await app.press('Play journey');
    await openPanel(app);
    await until(() => expect(app.says()).toContain('1 stop at Home is left out.'));
    expect(app.says()).toContain('Sofa → Pier');
    const exported = await exportedStory(app);
    expect(exported.scenes.map(({ title }) => title)).toEqual(['Pier']);
    expect(exported.title).not.toMatch(/Sofa/);
    expect(JSON.stringify(exported)).not.toMatch(/Sofa|"lat":37\.71\b/);
    app.unmount();
  } finally { await memory.close(); }
}, 120_000);

it('does not hand out the journey while Memory does not say where home and work are, unless somebody says to', async () => {
  const memory = await startFakeMemory({ events: [markerEvent(1, { title: 'Sofa' })], knownPlaces: null });
  const confirm = vi.fn(() => true);
  (globalThis as { confirm?: unknown }).confirm = confirm;
  try {
    at(`/?memory=${encodeURIComponent(memory.url)}`);
    const app = await start();
    await app.press('Memories');
    await app.pick('Sofa');
    await app.press('Save');
    await app.press('Scrapbook');
    await until(() => expect(app.says()).toContain('Companion Memory did not say where they are.'));
    expect(app.button('Download story file')!.props.disabled).toBe(true);

    await app.press('Download anyway');
    expect(confirm).toHaveBeenCalledOnce();
    await until(() => expect(app.says()).toContain('Home and work are not checked'));
    expect(app.button('Download story file')!.props.disabled).toBeFalsy();
    await app.press('Download story file');
    expect((JSON.parse(await saved.text()) as Story).scenes.map(({ title }) => title)).toEqual(['Sofa']);

    // The export asks on its own.
    await openPanel(app);
    expect(all(app.page, 'button').find((b) => words(b).includes('Export story JSON'))!.props.disabled).toBe(true);
    expect(app.button('Export anyway')).toBeDefined();
    app.unmount();
  } finally {
    delete (globalThis as { confirm?: unknown }).confirm;
    await memory.close();
  }
}, 120_000);

it('leaves open what somebody taps while Atlas is drawing the files', async () => {
  const { says, button, unmount } = await ownMap();
  globeOff();
  await until(() => expect(says()).toContain(OFF));
  // Many files take a while, and React goes on with its effects after the taps of that time.
  whenDrawn = () => {
    if (says().includes(LOADING)) return;
    whenDrawn = undefined;
    for (const end = Date.now() + 50; Date.now() < end;);
    queueMicrotask(() => click(button('Scrapbook')!));
  };
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(says()).toContain('Select a moment'));
  await settle();
  expect(says()).toContain('Select a moment');

  click(button('Scrapbook')!);
  await settle();
  expect(says()).not.toContain('Select a moment');
  whenDrawn = () => {
    if (bar.model.memories.length < 2) return;
    whenDrawn = undefined;
    for (const end = Date.now() + 50; Date.now() < end;);
    queueMicrotask(() => click(button('Scrapbook')!));
  };
  drop('lisbon.story.json', JOURNEY);
  await until(() => expect(says()).toContain('Select a moment'));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(says()).toContain('Select a moment');
  unmount();
}, 120_000);

it('goes on with a memory or a photo that somebody opens before the globe is there', async () => {
  const { says, press, pick, open, globe, unmount } = await start();
  await press('Memories');
  await press('Media');
  await press('Open ');
  expect(open()).toEqual(['journal', 'lightbox']);
  await globe();
  expect(open()).toEqual(['journal', 'lightbox']);
  unmount();

  const again = await start();
  await again.press('Memories');
  await again.pick('02 ·');
  const title = /02 · [^]{5}/.exec(again.says())![0];
  expect(again.open()).toEqual(['inspector']);
  await again.globe();
  expect(again.open()).toEqual(['inspector']);
  expect(again.says()).toContain(title);
  await again.press('Explore all memories');
  expect(again.open()).toEqual([]);
  again.unmount();
}, 120_000);

it('goes on with it, too, where the whole map was asked for before', async () => {
  const { says, press, pick, open, globe, unmount } = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }]);
  await until(() => expect(says()).not.toContain(LOADING));
  await press('Memories');
  await pick('Baker Beach');
  expect(open()).toEqual(['inspector']);
  await globe();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain('Baker Beach');
  expect(says()).not.toContain('Lake Tahoe');
  unmount();
}, 120_000);

it('says in the list that the files are on their way', async () => {
  const { says, press, unmount } = await ownMap();
  await press('Memories');
  expect(says()).toContain(LOADING);
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(says()).toContain('Baker Beach'));
  expect(says()).not.toContain(LOADING);
  unmount();
}, 120_000);

it('goes on from where somebody puts the time bar, or a guided journey, before the globe is there', async () => {
  const { says, press, open, globe, unmount } = await start();
  const ms = Date.parse('2026-04-09T05:10:00Z');
  bar.onScrub(ms);
  bar.onScrubEnd(ms);
  await settle();
  expect(open()).toEqual(['inspector']);
  const card = /Bangkok[^]{60}/.exec(says())![0];
  await globe();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(card);
  unmount();

  const again = await start();
  await again.press('Play journey');
  expect(again.says()).toContain('Scene 1 of 300');
  expect(again.open()).toEqual(['inspector']);
  await again.globe();
  expect(again.says()).toContain('Scene 1 of 300');
  expect(again.open()).toEqual(['inspector']);
  again.unmount();
}, 120_000);

it('goes on with what somebody taps while the globe is coming', async () => {
  for (const drawing of [1, 2]) {
    const sample = await start();
    await sample.press('Memories');
    const title = /02 · [^]{5}/.exec(sample.says())![0];
    await sample.globe(() => sample.tap(title), drawing);
    expect(sample.open()).toEqual(['inspector']);
    expect(sample.says()).toContain(title);
    sample.unmount();
  }

  const guided = await start();
  await guided.globe(() => click(guided.button('Play journey')!));
  expect(guided.says()).toContain('Scene 1 of 300');
  guided.unmount();

  const own = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }]);
  await until(() => expect(own.says()).not.toContain(LOADING));
  await own.press('Memories');
  await own.globe(() => own.tap('Baker Beach'));
  expect(own.open()).toEqual(['inspector']);
  expect(own.says()).toContain('Baker Beach');
  expect(own.says()).not.toContain('Lake Tahoe');
  own.unmount();
}, 120_000);

it('goes on playing when somebody presses Play while the globe is coming', async () => {
  const { unmount } = await start();
  let pressed = false;
  whenDrawn = () => {
    if (pressed || !hasGlobe) return;
    pressed = true;
    queueMicrotask(() => click({ props: { onClick: () => bar.onTogglePlay() } } as never));
    // React makes way for others when drawing has taken 5 ms.
    for (const from = performance.now(); performance.now() - from < 20;);
  };
  await globeComes();
  expect(pressed).toBe(true);
  expect(bar.playing).toBe(true);
  await tick();
  expect(globe.went.at(-1)).toMatch(/^3d \d/);
  unmount();
}, 120_000);

it('goes from the start of the time bar to the next stop before the globe is there', async () => {
  const { says, open, globe, unmount } = await start();
  const [, second, third] = bar.model.memories;
  bar.onStep(1);
  await settle();
  expect(says()).toContain(second!.title);
  bar.onStep(1);
  await settle();
  expect(says()).toContain(third!.title);
  await globe();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(third!.title);
  unmount();
}, 120_000);

it('opens the memory of the alert that starts Atlas', async () => {
  const { says, open, globe, unmount } = await start();
  const about = bar.model.memories[1]!;
  alertAbout = about.id;
  await globe();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(about.title);
  unmount();

  const files = [{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }, { fileName: 'trip.story.json', text: JOURNEY }];
  const own = await ownMap();
  bringBack(files);
  await until(() => expect(bar.model.memories.length).toBeGreaterThan(1));
  own.unmount();
  const again = await start(files);
  alertAbout = bar.model.memories.find(({ title }) => title === 'Baker Beach')!.id;
  await again.globe();
  expect(again.open()).toEqual(['inspector']);
  expect(again.says()).toContain('Baker Beach');
  again.unmount();
}, 120_000);

it('opens it with its time, in place of what is open by then', async () => {
  await leftFlat();
  const { says, press, pick, open, unmount } = await start();
  await press('Memories');
  await pick('03 ·');
  locate({ lat: 52.5, lon: 13.4 });
  await settle();
  const clocks = bar.model.memories.find(({ title }) => title.startsWith('02 ·'))!;
  alertAbout = clocks.id;
  await globeComes();
  await changed();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(clocks.title);
  expect(bar.currentMs).toBe(clocks.timeMs);
  expect(globe.went.at(-1)).toBe('columbus 41 -74');
  unmount();
}, 120_000);

it('leaves a guided journey for the memory of an alert', async () => {
  const { says, press, open, unmount } = await start();
  await globeComes();
  await press('Play journey');
  expect(says()).toContain('Scene 1 of 300');
  const about = bar.model.memories.find(({ title }) => title.startsWith('02 ·'))!;
  tapAlert(about.id);
  for (let i = 0; i < 5; i += 1) await settle();
  expect(says()).not.toContain('Scene 1 of 300');
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(about.title);
  expect(globe.went.at(-1)).toBe('3d 41 -74');
  unmount();
}, 120_000);

it('leaves a panel open on the way back from VR to a journey', async () => {
  at('/?xrReturn=1');
  const { says, press, open, globe, unmount } = await start();
  handBack({ story: loadStory(JSON.parse(JOURNEY)) });
  await until(() => expect(says()).toMatch(/lisbon/i));
  await press('Import & export');
  expect(says()).toContain(PANEL);
  await globe();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(PANEL);
  // Whoever moves the time bar wants to see the map.
  bar.onScrubEnd(Date.parse('2026-04-06T17:00:00Z'));
  await settle();
  expect(says()).not.toContain(PANEL);
  unmount();
}, 120_000);

it.each(['after the globe', 'with the globe'])('goes back to the place that somebody left for VR when the files come %s', async (when) => {
  at(`/?story=/stories/porto.json&xrReturn=1&t=${Date.parse('2026-05-16T15:00:00Z')}`);
  const { says, open, globe, unmount } = await start();
  const files = [importText('walk.gpx', WALK), importText('lake.gpx', LAKE)];
  const back = () => handBack({ files, story: loadStory(JSON.parse(LINKED)) });
  await globe(when === 'with the globe' ? back : undefined);
  if (when === 'after the globe') {
    // Nobody chose what Atlas opened by then.
    expect(says()).toContain('Foz do Douro');
    back();
  }
  await until(() => expect(bar.model.memories).toHaveLength(4));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain('Baker Beach');
  expect(says()).not.toContain('Foz do Douro');
  // The story alone ends before that, and plays back from there.
  expect(bar.playbackRate).toBe(1);
  unmount();
}, 120_000);

it('goes back to the place on their own map that somebody left for VR', async () => {
  const files = [{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }];
  (await ownMap()).unmount();
  at(`/?xrReturn=1&t=${Date.parse('2026-05-16T15:00:00Z')}`);
  const { says, open, unmount } = await start(files);
  await globeComes();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain('Baker Beach');
  expect(globe.went).toEqual(['3d 38 -123']);
  unmount();
}, 120_000);

it.each(['after the globe', 'with the globe', 'later than a tap'])('goes on with the journey that somebody left for VR when it comes %s', async (when) => {
  // After the time of the sample, which would lead to the same day.
  const summer = JOURNEY.replaceAll('2026-04', '2026-06');
  at(`/?xrReturn=1&t=${Date.parse('2026-06-06T17:00:00Z')}`);
  const { says, press, pick, open, globe, unmount } = await start();
  const back = () => handBack({ story: loadStory(JSON.parse(summer)) });
  if (when === 'later than a tap') {
    await press('Memories');
    await pick('02 ·');
    back();
    await until(() => expect(bar.model.memories).toHaveLength(2));
  }
  await globe(when === 'with the globe' ? back : undefined);
  if (when === 'after the globe') back();
  await until(() => expect(bar.model.memories).toHaveLength(2));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain('Alfama');
  expect(says()).not.toContain('Belem');
  unmount();
}, 120_000);

it('shows a journey that is dropped on the map', async () => {
  const { says, globe, unmount } = await start();
  await globe();
  drop('lisbon.story.json', JOURNEY);
  await until(() => expect(says()).toMatch(/lisbon/i));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(says()).not.toContain(PANEL);
  expect(says()).toContain('Play journey');
  unmount();
}, 120_000);

it('shows the whole map when a file is dropped on it, in place of the memory that is open', async () => {
  const { says, press, pick, open, globe, unmount } = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await globe();
  await press('Memories');
  await pick('Baker Beach');
  expect(open()).toEqual(['inspector']);
  drop('lake.gpx', LAKE);
  await until(() => expect(bar.model.memories).toHaveLength(2));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(open()).toEqual([]);
  expect(says()).toMatch(/My map[^]*Play journey/);
  unmount();
}, 120_000);

it('says so when a file that is dropped on the map holds no place', async () => {
  const { says, globe, unmount } = await start();
  await globe();
  drop('empty.gpx', '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"></gpx>');
  await until(() => expect(says()).toContain('empty.gpx'));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(says()).toMatch(/nothing locatable[^]*Take data out/);
  unmount();
}, 120_000);

/** The globe is on the screen. A map that was left flat, or that somebody wants flat, then changes its projection. */
const globeComes = async () => { globeOn(); for (let i = 0; i < 5; i += 1) await settle(); };
/** The projection has changed. */
const changed = async () => { globe.scene.completeMorph(); for (let i = 0; i < 5; i += 1) await settle(); };
/** The clock of the globe goes on. */
const tick = async () => {
  await new Promise((resolve) => { setTimeout(resolve, 120); });
  globe.clock.tick();
  await settle();
};
/** Somebody closes Atlas. */
const leave = ({ unmount }: { unmount: () => void }) => { page.dispatchEvent(new Event('pagehide')); unmount(); };
const FLAT = 'Flat map with height';
/** Somebody looked at the first memory of the sample, and left the map flat. */
async function leftFlat() {
  const app = await start();
  await app.press('Memories');
  await app.pick('01 ·');
  await globeComes();
  await app.press(FLAT);
  await changed();
  leave(app);
}
/** Puts memories of the sample into the scrapbook, and plays them. */
async function playScrapbook({ page: here, press, pick }: Awaited<ReturnType<typeof start>>, before?: () => void, rows = ['02 ·', '03 ·']) {
  for (const row of rows) {
    await press('Memories');
    await pick(row);
    await press('Save');
  }
  before?.();
  await press('Scrapbook');
  click(all(here, 'button').filter((b) => /play journey/i.test(b.props['aria-label'] ?? words(b))).at(-1)!);
  for (let i = 0; i < 5; i += 1) await settle();
}

it('opens the sample where somebody left it', async () => {
  const app = await start();
  await app.press('Memories');
  await app.pick('02 ·');
  await globeComes();
  expect(globe.went).toEqual(['3d 41 -74']);
  globe.look(38, -70);
  leave(app);
  const { says, open, unmount } = await start();
  await globeComes();
  expect(globe.went).toEqual(['3d 38 -70']);
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain('02 ·');
  unmount();

  const flat = await start();
  await flat.press(FLAT);
  await globeComes();
  await changed();
  expect(globe.went).toEqual(['columbus 38 -70']);
  flat.unmount();

  const back = await start();
  await globeComes();
  await changed();
  await back.press('My own map');
  await back.press('View the sample journey');
  for (let i = 0; i < 5; i += 1) await settle();
  expect(globe.went).toEqual(['columbus 38 -70', 'columbus all', 'columbus 38 -70']);
  back.unmount();
}, 120_000);

it('keeps the time of what somebody opens before the globe is there', async () => {
  const { press, pick, unmount } = await start();
  const { timeMs } = bar.model.memories.find(({ title }) => title.startsWith('03 ·'))!;
  await press('Memories');
  await pick('03 ·');
  expect(bar.currentMs).toBe(timeMs);
  await globeComes();
  expect(bar.currentMs).toBe(timeMs);
  unmount();

  await leftFlat();
  const guided = await start();
  await guided.press('Play journey');
  await guided.press('Next scene');
  expect(bar.currentMs).toBe(bar.model.memories[1]!.timeMs);
  await globeComes();
  expect(bar.currentMs).toBe(bar.model.memories[1]!.timeMs);
  await changed();
  expect(bar.currentMs).toBe(bar.model.memories[1]!.timeMs);
  expect(guided.says()).toContain('Scene 2 of 300');
  expect(globe.went).toEqual(['columbus 38 -122']);
  guided.unmount();
}, 120_000);

it('opens a map that was left flat at the time that somebody has chosen by then', async () => {
  await leftFlat();
  const { says, open, unmount } = await start();
  const ms = Date.parse('2026-04-09T05:10:00Z');
  bar.onScrub(ms);
  bar.onScrubEnd(ms);
  await settle();
  const card = /Bangkok[^]{60}/.exec(says())![0];
  await globeComes();
  expect(globe.went).toEqual([]);
  await changed();
  expect(globe.went).toEqual(['columbus 14 101']);
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain(card);
  expect(bar.currentMs).toBe(ms);
  unmount();
}, 120_000);

it('leaves closed what somebody closes while the projection changes', async () => {
  await leftFlat();
  const app = await start();
  await app.press('Memories');
  await app.pick('02 ·');
  await globeComes();
  expect(app.open()).toEqual(['inspector']);
  await app.press('Close memory');
  await changed();
  expect(app.open()).toEqual([]);
  expect(globe.went).toEqual(['columbus 41 -74']);
  app.unmount();

  const again = await start();
  await again.press('Memories');
  await again.pick('02 ·');
  await globeComes();
  await again.press('Explore all memories');
  await changed();
  expect(again.open()).toEqual([]);
  expect(globe.went).toEqual(['columbus all']);
  again.unmount();
}, 120_000);

it('goes on with what somebody opened when they choose another projection in the meantime', async () => {
  await leftFlat();
  const { press, pick, open, unmount } = await start();
  await press('Memories');
  await pick('02 ·');
  await globeComes();
  await press('Globe');
  await changed();
  expect(globe.went).toEqual(['3d 41 -74']);
  expect(open()).toEqual(['inspector']);
  unmount();
}, 120_000);

it('shows the whole map to whoever asks for it before the globe is there', async () => {
  const { press, pick, open, unmount } = await start();
  await press('Memories');
  await pick('02 ·');
  await press('Explore all memories');
  expect(open()).toEqual([]);
  await globeComes();
  expect(open()).toEqual([]);
  expect(globe.went).toEqual(['3d all']);
  unmount();

  const own = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }]);
  await until(() => expect(own.says()).not.toContain(LOADING));
  await own.press('Memories');
  await own.pick('Baker Beach');
  await own.press('Explore all memories');
  await globeComes();
  expect(own.open()).toEqual([]);
  expect(globe.went).toEqual(['3d all']);
  own.unmount();
}, 120_000);

it('goes to where somebody is, unless they have opened something since', async () => {
  const berlin = { lat: 52.5, lon: 13.4 };
  const { unmount } = await start();
  locate(berlin);
  await settle();
  await globeComes();
  expect(globe.went).toEqual(['3d 53 13']);
  unmount();

  const own = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(own.says()).not.toContain(LOADING));
  locate(berlin);
  await own.press('Memories');
  await own.pick('Baker Beach');
  await globeComes();
  expect(globe.went).toEqual(['3d 38 -123']);
  // Their place had its chance.
  drop('lake.gpx', LAKE);
  await until(() => expect(bar.model.memories).toHaveLength(2));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(globe.went).toEqual(['3d 38 -123', '3d all']);
  own.unmount();

  kept.clear();
  const journey = await start();
  locate(berlin);
  await playScrapbook(journey);
  await globeComes();
  expect(bar.playing).toBe(true);
  expect(globe.went).toEqual(['3d 41 -74']);
  journey.unmount();

  // Nor does the map go there later, once another projection has changed.
  kept.clear();
  const before = await start();
  await globeComes();
  await before.press('Memories');
  await before.pick('02 ·');
  globe.look(38, -70);
  leave(before);
  const later = await start();
  locate(berlin);
  await playScrapbook(later);
  await globeComes();
  await later.press(FLAT);
  await changed();
  await later.press('Back to all memories');
  await changed();
  expect(globe.went.at(-1)).toBe('3d 38 -70');
  later.unmount();

  kept.clear();
  const whole = await start();
  locate(berlin);
  await settle();
  await whole.press('Explore all memories');
  await globeComes();
  expect(globe.went).toEqual(['3d all']);
  whole.unmount();

  kept.clear();
  await leftFlat();
  const flat = await start();
  await globeComes();
  locate(berlin);
  await settle();
  await changed();
  expect(globe.went).toEqual(['columbus 53 13']);
  flat.unmount();

  kept.clear();
  await leftFlat();
  const all = await start();
  await globeComes();
  locate(berlin);
  await settle();
  await all.press('Explore all memories');
  await changed();
  expect(globe.went).toEqual(['columbus all']);
  all.unmount();
}, 120_000);

it('goes back to the view before a journey, whatever the projection by then', async () => {
  const app = await start();
  await globeComes();
  await playScrapbook(app, () => { globe.look(38, -70); });
  expect(app.button('Back to all memories')).toBeDefined();
  await app.press(FLAT);
  await changed();
  await app.press('Back to all memories');
  await changed();
  expect(globe.went.at(-1)).toBe('3d 38 -70');
  app.unmount();
}, 120_000);

it('plays a journey after the whole map was asked for', async () => {
  const app = await start();
  await app.press('Explore all memories');
  await playScrapbook(app);
  await globeComes();
  expect(bar.playing).toBe(true);
  expect(globe.went).toEqual(['3d 41 -74']);
  app.unmount();
}, 120_000);

it('shows the files that come to a map that plays, and leaves alone who is busy when the kept ones come', async () => {
  const { says, press, unmount } = await ownMap();
  await globeComes();
  expect(globe.went).toEqual(['3d all']);
  await press('Open a file');
  bringBack([{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }]);
  await until(() => expect(bar.model.memories).toHaveLength(2));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(says()).toContain(PANEL);
  expect(globe.went).toEqual(['3d all']);

  bar.onTogglePlay();
  await settle();
  expect(bar.playing).toBe(true);
  drop('peak.gpx', WALK.replace('37.8', '46.6').replace('-122.5', '8').replace('Baker Beach', 'Eiger'));
  await until(() => expect(bar.model.memories).toHaveLength(3));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(bar.playing).toBe(false);
  expect(globe.went.at(-1)).toBe('3d all');
  expect(globe.went.length).toBeGreaterThan(1);
  unmount();
}, 120_000);

it('begins a journey again on a map that changes its projection, and one that plays already', async () => {
  const app = await start();
  await app.press(FLAT);
  await playScrapbook(app);
  await globeComes();
  expect(bar.playing).toBe(true);
  await changed();
  await tick();
  expect(globe.went).toEqual(['columbus 41 -74']);
  app.unmount();

  kept.clear();
  const { press, unmount } = await start();
  await globeComes();
  await press('Import & export');
  const saved = loadStory(JSON.parse(JOURNEY));
  openSaved(saved);
  for (let i = 0; i < 5; i += 1) await settle();
  expect(bar.playing).toBe(true);
  expect(globe.went.at(-1)).toBe('3d 39 -9');
  const flights = globe.went.length;
  openSaved(saved);
  for (let i = 0; i < 5; i += 1) await settle();
  expect(bar.playing).toBe(true);
  expect(globe.went).toHaveLength(flights + 1);
  unmount();
}, 120_000);

it('opens the area that is kept for use without the internet, whatever the projection', async () => {
  savedArea = { lat: 47.4, lon: 8.5, radiusKm: 5, levels: [] };
  try {
    const { press, unmount } = await start();
    await press(FLAT);
    await globeComes();
    await changed();
    expect(globe.went).toEqual(['columbus 47 9']);
    unmount();
  } finally { savedArea = null; }
}, 120_000);

it('keeps the speed that somebody chooses before the globe is there', async () => {
  const { unmount } = await start();
  bar.onPlaybackRate(2);
  await settle();
  await globeComes();
  expect(bar.playbackRate).toBe(2);
  unmount();
}, 120_000);

it('shows the whole map with a title, which has no place', async () => {
  at('/?story=/stories/japan.json');
  const { press, says, unmount } = await start();
  await press('Play guided journey');
  await globeComes();
  expect(says()).toContain('The beginning');
  expect(globe.went).toEqual(['3d all']);
  unmount();

  const again = await start();
  const ms = Date.parse('2026-04-01T00:00:00Z');
  bar.onScrub(ms);
  bar.onScrubEnd(ms);
  await settle();
  await globeComes();
  expect(again.open()).toEqual(['inspector']);
  expect(globe.went).toEqual(['3d all']);
  again.unmount();
}, 120_000);

it('keeps how a map was left when somebody asks for all of it before the globe is there', async () => {
  const before = await start();
  const { timeMs } = bar.model.memories.find(({ title }) => title.startsWith('03 ·'))!;
  await before.press('Memories');
  await before.pick('03 ·');
  await globeComes();
  bar.onPlaybackRate(2);
  await before.press(FLAT);
  await changed();
  leave(before);

  const { press, open, unmount } = await start();
  await press('Explore all memories');
  await globeComes();
  await changed();
  expect(globe.went).toEqual(['columbus all']);
  expect(bar.currentMs).toBe(timeMs);
  expect(bar.playbackRate).toBe(2);
  expect(open()).toEqual([]);
  unmount();

  const other = await start();
  await other.press('Explore all memories');
  await other.press('Globe');
  bar.onPlaybackRate(1);
  await globeComes();
  await changed();
  expect(globe.went).toEqual(['3d all']);
  expect(bar.currentMs).toBe(timeMs);
  expect(bar.playbackRate).toBe(1);
  other.unmount();
}, 120_000);

it('leaves closed what somebody opens and closes before the globe is there, and keeps its time', async () => {
  const { press, open, unmount } = await start();
  const ms = Date.parse('2026-04-09T05:10:00Z');
  bar.onScrub(ms);
  bar.onScrubEnd(ms);
  await settle();
  await press('Close memory');
  await globeComes();
  expect(open()).toEqual([]);
  expect(globe.went).toEqual(['3d all']);
  expect(bar.currentMs).toBe(ms);
  unmount();

  // Not the memory of the last time.
  kept.clear();
  await leftFlat();
  const again = await start();
  const { timeMs } = bar.model.memories.find(({ title }) => title.startsWith('03 ·'))!;
  await again.press('Memories');
  await again.pick('03 ·');
  await again.press('Close memory');
  await globeComes();
  await changed();
  expect(again.open()).toEqual([]);
  expect(globe.went).toEqual(['columbus all']);
  expect(bar.currentMs).toBe(timeMs);
  again.unmount();

  // Nor does a journey go on by itself.
  kept.clear();
  const journey = await start();
  await playScrapbook(journey);
  const { timeMs: second } = bar.model.memories[1]!;
  await journey.press('Memories');
  await journey.pick('03 ·');
  await journey.press('Close memory');
  await globeComes();
  expect(bar.playing).toBe(false);
  expect(journey.open()).toEqual([]);
  expect(globe.went).toEqual(['3d all']);
  expect(bar.currentMs).toBe(second);
  journey.unmount();
  kept.clear();

  // Nor the newest one of their own map, also where the one that they closed has no date.
  const files = [WALK, LAKE, WALK.replace(/<time>.*<\/time>/, '').replace('37.8', '46.6').replace('-122.5', '8').replace('Baker Beach', 'Eiger')]
    .map((text, i) => ({ fileName: `${i}.gpx`, text }));
  (await ownMap()).unmount();
  for (const row of ['Baker Beach', 'Eiger']) {
    const own = await start(files);
    await own.press('Memories');
    await own.pick(row);
    await own.press('Close memory');
    await globeComes();
    expect(own.open()).toEqual([]);
    expect(globe.went).toEqual(['3d all']);
    own.unmount();
  }
}, 120_000);

it('plays a journey from its start after one that came back from VR', async () => {
  at(`/?xrReturn=1&t=${Date.parse('2026-04-06T17:00:00Z')}`);
  const app = await start();
  handBack({ story: loadStory(JSON.parse(JOURNEY)) });
  await until(() => expect(bar.model.memories).toHaveLength(2));
  await app.press('Explore all memories');
  await globeComes();
  expect(bar.playing).toBe(false);
  await app.press('Back to all memories');
  await playScrapbook(app);
  expect(bar.playing).toBe(true);
  expect(globe.went.at(-1)).toBe('3d 41 -74');
  app.unmount();
}, 120_000);

it('shows the view of a link to whoever opens and closes something before the globe is there', async () => {
  at(`/?view=48.86,2.35,900000,0,-90&t=${Date.parse('2026-04-09T05:10:00Z')}`);
  const app = await start();
  await app.press('Memories');
  await app.pick('02 ·');
  const chosen = bar.currentMs;
  await app.press('Close memory');
  await globeComes();
  expect(app.open()).toEqual([]);
  expect(bar.currentMs).toBe(chosen);
  expect(globe.went).toEqual(['3d 49 2']);
  app.unmount();
}, 120_000);

it('begins another map at its own time', async () => {
  const files = [{ fileName: 'walk.gpx', text: WALK }, { fileName: 'lake.gpx', text: LAKE }];
  (await ownMap()).unmount();
  const own = await start(files);
  await own.press('Memories');
  await own.pick('Baker Beach');
  await own.press('View the sample journey');
  await globeComes();
  expect(own.open()).toEqual([]);
  expect(globe.went).toEqual(['3d all']);
  expect(bar.currentMs).toBe(bar.model.memories[0]!.timeMs);
  own.unmount();

  // The address is about the sample.
  at(`/?t=${Date.parse('2026-06-20T15:00:00Z')}`);
  const { press, unmount } = await start(files);
  await press('My own map');
  bringBack(files);
  await until(() => expect(bar.model.memories).toHaveLength(2));
  await globeComes();
  expect(globe.went).toEqual(['3d all']);
  expect(bar.currentMs).toBe(Date.parse('2026-05-16T15:00:00Z'));
  unmount();
}, 120_000);

it('plays a journey in place of a place that somebody looked up', async () => {
  const app = await start();
  await playScrapbook(app, () => { lookUp({ id: 'berlin', label: 'Berlin, Germany', name: 'Berlin', lat: 52.5, lon: 13.4 }); });
  await globeComes();
  expect(bar.playing).toBe(true);
  expect(globe.went).toEqual(['3d 41 -74']);
  app.unmount();
}, 120_000);

it('plays a journey in the projection that the map was left in', async () => {
  await leftFlat();
  const app = await start();
  await playScrapbook(app);
  await globeComes();
  expect(bar.playing).toBe(true);
  await changed();
  await tick();
  expect(globe.went).toEqual(['columbus 41 -74']);
  await app.press('Back to all memories');
  expect(globe.went).toEqual(['columbus 41 -74', 'columbus 38 -122']);
  app.unmount();

  // Also before the globe is there, whatever stop somebody opened. The scrapbook is still full.
  const back = await start();
  await playScrapbook(back, undefined, []);
  await back.press('Memories');
  await back.pick('03 ·');
  await back.press('Back to all memories');
  await globeComes();
  await changed();
  expect(globe.went).toEqual(['columbus 38 -122']);
  back.unmount();

  // A link into the sample opens it on the globe, and the journey stays there.
  at(`/?t=${Date.parse('2026-03-03T22:40:00Z')}`);
  const linked = await start();
  await globeComes();
  await playScrapbook(linked, undefined, []);
  await tick();
  expect(globe.went.filter((flight) => !flight.startsWith('3d'))).toEqual([]);
  expect(globe.scene.mode).toBe(Cesium.SceneMode.SCENE3D);
  linked.unmount();
}, 120_000);

it('goes to the only stop of a journey, and to one that it passes, once the projection has changed', async () => {
  const one = await start();
  await one.press(FLAT);
  await playScrapbook(one, undefined, ['02 ·']);
  await globeComes();
  expect(globe.went).toEqual([]);
  await changed();
  expect(globe.went).toEqual(['columbus 41 -74']);
  expect(one.open()).toEqual(['inspector']);
  one.unmount();

  // The last stop, and one before others.
  for (const [rows, second, goesOn] of [[['02 ·', '03 ·'], '64 -23', false], [['01 ·', '02 ·', '03 ·'], '41 -74', true]] as const) {
    kept.clear();
    const app = await start();
    await playScrapbook(app, undefined, [...rows]);
    await globeComes();
    await app.press(FLAT);
    const { timeMs } = bar.model.memories[1]!;
    globe.clock.currentTime = Cesium.JulianDate.fromDate(new Date(timeMs - 1));
    globe.clock.multiplier = 1;
    await tick();
    await tick();
    expect(bar.currentMs).toBeGreaterThanOrEqual(timeMs);
    expect(bar.playing).toBe(goesOn);
    await changed();
    await tick();
    expect(globe.went.at(-1)).toBe(`columbus ${second}`);
    app.unmount();
  }
}, 120_000);

/** A story whose scenes are called as in every other one that Atlas composed. */
const composed = (title: string, lat: number, year: number) => JSON.stringify({
  schema: 'companion.atlas/story@1', id: title.toLowerCase(), title, scenes: ['morning', 'evening'].map((part, i) => ({
    id: `scene_auto_${i}`, title: `${title}, ${part}`, narrative: `Our ${part} in ${title}.`, time: `${year}-05-0${i + 1}T10:00:00Z`,
    camera: { location: { lat, lon: -8 - i }, range: 4000 },
  })),
});

/** Atlas over a Memory with one visit, on `days` days: with a new page for each. */
async function withMemory(...days: ((app: Awaited<ReturnType<typeof start>>, memory: FakeMemoryServer) => Promise<void>)[]) {
  const memory = await startFakeMemory({ events: [markerEvent(1)] });
  try {
    for (const day of days) {
      at(`/?memory=${encodeURIComponent(memory.url)}`);
      const app = await start();
      await day(app, memory);
      app.unmount();
    }
  } finally { await memory.close(); }
}
const openPanel = async (app: Awaited<ReturnType<typeof start>>) => {
  if (!app.says().includes(PANEL)) await app.press('Import & export');
  await until(() => expect(app.says()).toContain(PANEL));
};
/** Until the map loads what the Memory has by then. */
async function exportMap(app: Awaited<ReturnType<typeof start>>, memory: FakeMemoryServer) {
  const loads = memory.searches.length;
  await openPanel(app);
  await app.press('Export to Memory');
  await until(() => expect(app.says()).toMatch(/Export to Memory[^]*Saved to Companion Memory/));
  await until(() => expect(memory.searches.length).toBeGreaterThan(loads));
  await settle();
}
const saves = (memory: FakeMemoryServer, story: boolean) => memory.events.filter((row) => row.sourceSystem === 'companion-atlas' && (row.eventType === 'atlas-story') === story);
const onTheMap = () => bar.model.memories.map(({ title }) => title).sort();

it('exports one story after another that calls its stops the same, and changes nothing of the first', () => withMemory(async (app, memory) => {
  drop('porto.json', composed('Porto', 41, 2025));
  await until(() => expect(onTheMap()).toHaveLength(3));
  await globeComes();
  await app.press('Memories');
  await app.pick('Porto, evening');
  const [moment, went] = [bar.currentMs, globe.went.length];
  await exportMap(app, memory);
  // What they look at stays: the card, the clock and the view.
  expect(app.open()).toContain('inspector');
  expect(bar.currentMs).toBe(moment);
  expect(globe.went).toHaveLength(went);
  expect(onTheMap()).toEqual(['Porto, evening', 'Porto, morning', 'Visit 1']);

  await app.press('Remove porto.json');
  // They are memories by now.
  await until(() => expect(onTheMap()).toEqual(['Porto, evening', 'Porto, morning', 'Visit 1']));
  drop('faro.json', composed('Faro', 37, 2026));
  await until(() => expect(onTheMap()).toHaveLength(5));
  await exportMap(app, memory);
  expect(saves(memory, false).map(({ title }) => title)).toEqual(['Porto, morning', 'Porto, evening', 'Faro, morning', 'Faro, evening']);
}), 120_000);

const note = (id: string, text: string, lat: number) => ({ id, type: 'note', text, position: { lat, lon: -8 }, source: { kind: 'manual' } });
/** What somebody drew on the map of their Memory. */
/** What Atlas keeps here for this Memory when they connect to it without an account. */
const drew = (memory: FakeMemoryServer, ...items: object[]) => kept.set(`atlas.drawn.v1:${memory.url} unnamed`, JSON.stringify({ v: 1, items }));

it('exports the first note of a file and the first one that they drew, which version 0.3 called the same', () => {
  return withMemory(async (_, memory) => { drew(memory, note('draw-note-1', 'Our camp.', 40)); }, async (app, memory) => {
    for (const [i, text] of ['Best pizza.', 'Great view.'].entries()) {
      drop(`friend ${i}.json`, JSON.stringify({ schema: 'companion.atlas/story@1', id: 'local-imports', title: 'My map', scenes: [], items: [note('draw-note-1', text, 41)] }));
      await until(() => expect(app.says()).toMatch(new RegExp(`Import & export\\s+${i + 1}`)));
    }
    for (let i = 0; i < 2; i += 1) {
      await exportMap(app, memory);
      expect(saves(memory, false).map(({ title }) => title).sort()).toEqual(['Best pizza.', 'Great view.', 'Our camp.']);
    }
  });
}, 120_000);

/** What "Export story JSON" writes. */
async function exportedStory(app: Awaited<ReturnType<typeof start>>): Promise<Story> {
  const file = vi.spyOn(URL, 'createObjectURL');
  await openPanel(app);
  await app.press('Export story JSON');
  const story = JSON.parse(await (file.mock.lastCall![0] as Blob).text()) as Story;
  file.mockRestore();
  return story;
}

it('saves a note as they wrote it last, and gives it away once, while older copies of their map are open', async () => {
  const id = 'draw-note-3f9a2c01';
  const copies: string[] = [];
  await withMemory(async (_, memory) => { drew(memory, note(id, 'Our camp.', 40)); }, async (app, memory) => {
    await exportMap(app, memory);
    copies.push(JSON.stringify(await exportedStory(app)));
    drew(memory, note(id, 'Our camp, second night.', 40));
  }, async (app, memory) => {
    copies.push(copies[0]!.replaceAll('Our camp.', 'Our camp, first night.'));
    for (const [i, copy] of copies.entries()) {
      drop(`copy ${i}.json`, copy);
      await until(() => expect(app.says()).toMatch(new RegExp(`Import & export\\s+${2 * i + 2}`)));
      await exportMap(app, memory);
      expect(saves(memory, false).map(({ title }) => title)).toEqual(['Our camp, second night.']);
      expect((await exportedStory(app)).items!.filter(({ type }) => type === 'note')).toMatchObject([note(id, 'Our camp, second night.', 40)]);
    }
  });

  // On a map of their own the files are part of it, and nothing that it shows is missing in an export.
  at('/');
  kept.set('atlas.drawn.v1', JSON.stringify({ v: 1, items: [note(id, 'Our camp, second night.', 40)] }));
  const app = await start(copies.map((text, i) => ({ fileName: `copy ${i}.json`, text })));
  const notes = (await exportedStory(app)).items!.flatMap((item) => (item.type === 'note' ? item.text : []));
  expect(notes.sort()).toEqual(['Our camp, first night.', 'Our camp, second night.', 'Our camp.']);
  app.unmount();
}, 120_000);

/** What a link carries as somebody's sign-in. Their Memory names the account in it. */
const signInOf = (account: string) => ['e30', btoa(JSON.stringify({ sub: account })), 'x'].join('.');

it('asks whose work it is before anybody sees or exports what earlier versions kept for a Memory', async () => {
  const memory = await startFakeMemory({ events: [markerEvent(1)] });
  kept.set(`atlas.drawn.v1:${memory.url}`, JSON.stringify({ v: 1, items: [note('draw-note-1', 'Our camp.', 40)] }));
  kept.set(`atlas.scenes.v1:${memory.url}`, JSON.stringify({ v: 1, adoptedFrom: null, scenes: [{ id: 'atlas-scene-1', title: 'The fog' }] }));
  kept.set(`atlas.layers.v1:${memory.url}`, JSON.stringify({ v: 1, layers: [{ id: 'l1', name: 'My tiles', url: 'https://tiles.example/{z}/{x}/{y}.png', format: 'xyz' }] }));
  const connect = (account: string) => {
    at(`/?memory=${encodeURIComponent(memory.url)}&token=${signInOf(account)}`);
    return start();
  };
  const answer = async (app: Awaited<ReturnType<typeof start>>, name: string) => {
    click(all(app.page, 'button').find((button) => words(button).trim() === name)!);
    await settle();
  };
  const work = async (app: Awaited<ReturnType<typeof start>>) => {
    const story = JSON.stringify(await exportedStory(app));
    return ['Our camp.', 'The fog', 'tiles.example'].filter((one) => story.includes(one));
  };
  try {
    let app = await connect('bea');
    expect(await work(app)).toEqual([]);
    expect(app.says()).toMatch(/Is this your work\?[^]*1 drawing, 1 scene and 1 map layer/);
    await answer(app, 'No');
    app.unmount();
    app = await connect('bea');
    expect(app.says()).not.toContain('Is this your work?');
    app.unmount();

    app = await connect('ana');
    const reload = vi.fn();
    Object.assign(location, { reload });
    await answer(app, 'Yes, it’s mine');
    expect(reload).toHaveBeenCalledOnce();
    app.unmount();
    app = await connect('ana');
    expect(app.says()).not.toContain('Is this your work?');
    expect(await work(app)).toEqual(['Our camp.', 'The fog', 'tiles.example']);
    app.unmount();
    app = await connect('bea');
    expect(await work(app)).toEqual([]);
    app.unmount();
  } finally { await memory.close(); }
}, 120_000);

it('gives a story from a link away with what its author drew as they changed it, and only once', async () => {
  kept.set(`atlas.drawn.v1:story:${fingerprint('/stories/porto.json')}`, JSON.stringify({ v: 1, items: [
    { id: 'ribeira', type: 'marker', title: 'Ribeira at night', position: { lat: 41.14, lon: -8.61 }, source: { kind: 'manual' } },
  ] }));
  at('/?story=/stories/porto.json');
  const app = await start();
  expect((await exportedStory(app)).items!.map(({ title }) => title)).toEqual(['Ribeira at night', 'Foz do Douro']);
  app.unmount();
}, 120_000);

it('gives a scene of theirs away beside the one with its id in an older copy of their map', async () => {
  const scene = (title: string) => ({ id: 'atlas-scene-1', title, time: '2026-05-16T10:00:00Z', camera: { lon: -8.6, lat: 41 } });
  kept.set('atlas.scenes.v1', JSON.stringify({ v: 1, adoptedFrom: null, scenes: [scene('Ribeira in June')] }));
  const copy = { schema: 'companion.atlas/story@1', id: 'local-imports', title: 'My map', scenes: [scene('Ribeira in May')] };
  const app = await start([{ fileName: 'my-map.json', text: JSON.stringify(copy) }]);
  await until(() => expect(onTheMap()).toEqual(['Ribeira in May']));
  expect((await exportedStory(app)).scenes.map(({ title }) => title).sort()).toEqual(['Ribeira in June', 'Ribeira in May']);
  app.unmount();
}, 120_000);

it('keeps the map when the Memory does not answer after an export', () => withMemory(async (app, memory) => {
  drop('porto.json', composed('Porto', 41, 2025));
  await until(() => expect(onTheMap()).toHaveLength(3));
  // It takes everything, and is gone when the map asks for it.
  const { fetch } = globalThis;
  const gone = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
  globalThis.fetch = (what, init) => /\bsearch\s*\(/.test(String(init?.body)) ? gone() : fetch(what, init);
  await openPanel(app);
  await app.press('Export to Memory');
  await until(() => expect(app.says()).toContain('Saved to Companion Memory'));
  await until(() => expect(gone).toHaveBeenCalled());
  await settle();
  globalThis.fetch = fetch;
  expect(saves(memory, true)).toHaveLength(1);
  expect(app.says()).toContain(PANEL);
  expect(onTheMap()).toHaveLength(3);
}), 120_000);

it('says at once that words which somebody wrote on a card were not kept, and what they can do', async () => {
  const app = await ownMap();
  bringBack([{ fileName: 'walk.gpx', text: WALK }]);
  await until(() => expect(onTheMap()).toEqual(['Baker Beach']));
  const write = async (words: string) => {
    if (!app.open().includes('inspector')) {
      await app.press('Memories');
      await app.pick('Baker Beach');
    }
    await app.press(app.button('Edit caption') ? 'Edit caption' : 'Draft a scrapbook caption');
    (all(app.page, 'textarea')[0]!.props.onChange as (event: object) => void)({ target: { value: words } });
    await settle();
    await app.press('Save caption');
  };
  await write('Fog.');
  expect(app.says()).not.toContain('Not everything could be kept');

  noRoom();
  await write('No fog at all.');
  const NOT_KEPT = 'Not everything could be kept on this device.';
  expect(app.says()).toContain(`${NOT_KEPT} Open the scrapbook and download the story before you close Atlas.`);
  await app.press('Scrapbook');
  expect(app.says()).toMatch(new RegExp(`${NOT_KEPT}\\s+Download\\s+the story before you close Atlas`));
  expect(app.says()).not.toContain('Open the scrapbook and');
  expect(app.button('Download story')).toBeDefined();
  // Without what was not kept, there is nothing to download.
  await app.press('Remove Baker Beach');
  await app.press('Close scrapbook');
  expect(app.open()).toContain('inspector');
  expect(app.says()).not.toContain(NOT_KEPT);
  expect(kept.get('atlas.scrapbook.v2:local-imports')).toContain('Fog.');
  app.unmount();

  // Its file is not open, so that there is no story to download.
  const later = await start([]);
  await until(() => expect(later.says()).not.toContain(LOADING));
  await later.press('Scrapbook');
  (all(later.page, 'input').find((field) => field.props['aria-label'] === 'Journey title')!.props.onChange as (event: object) => void)({ target: { value: 'My May' } });
  await until(() => expect(later.says()).toMatch(new RegExp(`${NOT_KEPT}\\s+Open the file again, then download\\s+the story`)));
  expect(later.button('Download story')).toBeUndefined();
  later.unmount();
}, 120_000);

/** Collects both stops of a story, saves the journey, and leaves the scrapbook empty. */
async function saveJourney(app: Awaited<ReturnType<typeof start>>, title: string) {
  const stops = [`${title}, morning`, `${title}, evening`];
  for (const stop of stops) {
    await app.press('Memories');
    await app.pick(stop);
    await app.press('Save');
  }
  await app.press('Scrapbook');
  await app.press('Save to Memory');
  await until(() => expect(app.says()).toContain('Saved to Companion Memory'));
  for (const stop of stops) await app.press(`Remove ${stop}`);
}

it('saves a journey from each of two stories that call their stops the same', () => withMemory(async (app, memory) => {
  for (const [title, lat, year] of [['Porto', 41, 2025], ['Faro', 37, 2026]] as const) {
    drop(`${title}.json`, composed(title, lat, year));
    await until(() => expect(onTheMap()).toContain(`${title}, morning`));
    await saveJourney(app, title);
    await openPanel(app);
    await app.press(`Remove ${title}.json`);
  }
  const words = saves(memory, true).map((row) => (row.metadata!.story as { scenes: { narrative: string }[] }).scenes.map(({ narrative }) => narrative));
  expect(words).toEqual([['Our morning in Porto.', 'Our evening in Porto.'], ['Our morning in Faro.', 'Our evening in Faro.']]);
}), 120_000);

const FOG = (letters: number) => ({ id: 'fog', type: 'photo', title: 'Fog on the bridge', position: { lat: 37.8, lon: -122.5 },
  time: { at: '2026-05-16T15:00:00Z' }, media: { url: `data:image/jpeg;base64,/9j/${'A'.repeat(letters)}` } });
const album = (letters = 4000) => JSON.stringify({ schema: 'companion.atlas/story@1', id: 'walk', title: 'Walk', scenes: [], items: [FOG(letters)] });
/** The journey that is saved there, with the letters of the pictures in it. */
const journeys = (memory: FakeMemoryServer) => saves(memory, true).map((row) => {
  const { scenes, items = [] } = row.metadata!.story as { scenes: { title: string }[]; items?: { media?: { url: string } }[] };
  return [scenes.map(({ title }) => title), items.map(({ media }) => media?.url.length)];
});
/** A scene that they made over this Memory, with a photo from a file. */
const madeScene = (memory: FakeMemoryServer) => kept.set(`atlas.scenes.v1:${memory.url} unnamed`,
  JSON.stringify({ v: 1, adoptedFrom: null, scenes: [{ id: 'atlas-scene-1', title: 'The fog', itemIds: ['fog'] }] }));

it('keeps the photo of a scene in a journey that is saved again: while it plays, and without the file', () => {
  const save = async (app: Awaited<ReturnType<typeof start>>, memory: FakeMemoryServer) => {
    await app.press('Scrapbook');
    await app.press('Save to Memory');
    await until(() => expect(app.says()).toContain('Saved to Companion Memory'));
    expect(journeys(memory)).toEqual([[['Visit 1', 'The fog'], [4027]]]);
  };
  return withMemory(async (app, memory) => { madeScene(memory); await until(() => expect(onTheMap()).toEqual(['Visit 1'])); }, async (app, memory) => {
    drop('walk.json', album());
    await until(() => expect(onTheMap()).toHaveLength(2));
    await app.press('Memories');
    await app.pick('Visit 1');
    await app.press('Save');
    await save(app, memory);
    const drawer = all(app.page, 'aside').find((node) => String(node.props.className).includes('sbdrawer'))!;
    click(all(drawer, 'button').find((button) => button.props['aria-label'] === 'Play journey')!);
    await settle();
    await openPanel(app);
    saves(memory, true)[0]!.metadata = {};
    await exportMap(app, memory);
    expect(journeys(memory)).toEqual([[['Visit 1', 'The fog'], [4027]]]);
  }, async (app, memory) => {
    // It went there with the journey, and comes back without its picture.
    await until(() => expect(onTheMap()).toEqual(['Fog on the bridge', 'Visit 1']));
    await save(app, memory);
  });
}, 120_000);

it('saves a journey without its photos when they are too large, and says so', () => withMemory(async (_, memory) => madeScene(memory), async (app, memory) => {
  drop('walk.json', album(10.5 * 1024 * 1024));
  await until(() => expect(onTheMap()).toHaveLength(2));
  await app.press('Memories');
  await app.pick('Visit 1');
  await app.press('Save');
  await app.press('Scrapbook');
  await app.press('Save to Memory');
  await until(() => expect(app.says()).toMatch(/without/));
  expect(journeys(memory)).toEqual([[['Visit 1', 'The fog'], [undefined]]]);
}), 120_000);
