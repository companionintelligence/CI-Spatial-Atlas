/**
 * The whole app, with stand-ins for the globe and for the parts that ask a page for more than the nodes of
 * mount.ts have. Atlas can be used before the globe is ready, and before the files that this device keeps are
 * back. Whoever has opened something by then goes on with it, and nothing leaves Atlas without those files.
 */
import 'cesium'; // Before the stand-ins for a page, which it would take for a real one.
import { readFileSync } from 'node:fs';
import { loadStory } from '@companion-atlas/story';
import { createElement, useEffect, useLayoutEffect } from 'react';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { all, click, mount, settle, words } from './mount.js';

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
type Files = { fileName: string; text: string }[];
let bringBack!: (files: Files) => void;
/** Atlas goes on without the globe, which frames the map here as a globe would. */
let globeOff!: () => void;
/** Runs each time that Atlas has drawn itself, before its effects. */
let whenDrawn: (() => void) | undefined;
/** The memory of an alert that somebody taps. A phone tells Atlas once there is a globe. */
let alertAbout: string | undefined;
/** What the time bar is given. */
let bar!: {
  model: { memories: { id: string; title: string }[] };
  onScrub: (ms: number) => void; onScrubEnd: (ms: number) => void; onStep: (dir: 1 | -1) => void;
};
/** Hands over what was open before VR. */
let handBack!: (handed: object) => void;
vi.mock('../src/story/myMap.js', async (actual) => ({
  ...await actual<object>(), keptFiles: () => new Promise((resolve) => { bringBack = resolve; }), keepFile: async () => true,
}));
vi.mock('../src/renderers/CesiumStoryViewer.js', () => ({
  CesiumStoryViewer: ({ onGlobeStatus }: { onGlobeStatus: (status: string) => void }) => {
    useEffect(() => { globeOff = () => onGlobeStatus('off'); }, []);
    useLayoutEffect(() => whenDrawn?.());
    return null;
  },
}));
vi.mock('../src/ui/Backdrop.js', () => ({ Starfield: () => null }));
vi.mock('../src/ui/TimeMachine.js', () => ({ TimeMachine: (props: typeof bar) => { bar = props; return null; } }));
vi.mock('../src/story/localHandoff.js', async (actual) => ({
  ...await actual<object>(), readLocalHandoff: () => new Promise((resolve) => { handBack = resolve; }),
}));
vi.mock('../src/location/useDeviceLocation.js', async (actual) => ({
  ...await actual<object>(),
  useDeviceLocation: ({ onAlertOpened }: { onAlertOpened: (id: string) => void }) => {
    useEffect(() => {
      if (!alertAbout || !whatItSays().includes(OFF)) return;
      onAlertOpened(alertAbout);
      alertAbout = undefined;
    });
    return { locating: false, nearby: false, position: null, note: null, toggleLocating() {}, toggleNearby() {} };
  },
}));

const element = (): Record<string, unknown> => ({
  addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, append() {}, remove() {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, dataset: {}, style: { setProperty() {}, removeProperty() {} },
  querySelector: () => null, querySelectorAll: () => [], contains: () => false, getContext: () => null,
});
class Observer { observe() {} disconnect() {} }
const kept = new Map<string, string>();
const storage = {
  getItem: (name: string) => kept.get(name) ?? null, setItem: (name: string, value: string) => { kept.set(name, value); },
  removeItem: (name: string) => { kept.delete(name); }, key: (i: number) => [...kept.keys()][i] ?? null, get length() { return kept.size; },
};
const page = new EventTarget();
const at = (url: string) => vi.stubGlobal('location', new URL(url, 'https://localhost/'));
const STORY = readFileSync(new URL('../public/stories/world-postcards.json', import.meta.url), 'utf8');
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
  fetch: async (what: unknown) => {
    if (String(what).includes('world-postcards.json')) return new Response(STORY);
    if (String(what).includes('porto.json')) return new Response(LINKED);
    throw new TypeError('Failed to fetch');
  },
})) vi.stubGlobal(name, value);
const { AtlasApp } = await import('../src/AtlasApp.js');
const { importText } = await import('../src/interop/importFile.js');

beforeEach(() => { kept.clear(); whenDrawn = alertAbout = undefined; at('/'); });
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
  const pick = async (row: string) => { click(all(app.page, 'button').find((b) => !b.props['aria-label'] && words(b).includes(row))!); await settle(); };
  /** The globe is there, or Atlas goes on without it, which opens the map in the same way. */
  const globe = async () => {
    globeOff();
    await until(() => expect(says()).toContain(OFF));
    for (let i = 0; i < 5; i += 1) await settle();
  };
  await until(() => {
    if (files) bringBack(files);
    expect(button('Memories')).toBeDefined();
  });
  return { ...app, says, button, press, pick, open, globe };
}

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

it('goes back to the place that somebody left for VR, also where the globe was there before the files', async () => {
  at(`/?story=/stories/porto.json&xrReturn=1&t=${Date.parse('2026-05-16T15:00:00Z')}`);
  const { says, open, globe, unmount } = await start();
  await globe();
  // Nobody chose what Atlas opened by then.
  expect(says()).toContain('Foz do Douro');
  const files = [importText('walk.gpx', WALK), importText('lake.gpx', LAKE)];
  handBack({ files, story: loadStory(JSON.parse(LINKED)) });
  await until(() => expect(bar.model.memories).toHaveLength(4));
  for (let i = 0; i < 5; i += 1) await settle();
  expect(open()).toEqual(['inspector']);
  expect(says()).toContain('Baker Beach');
  expect(says()).not.toContain('Foz do Douro');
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
