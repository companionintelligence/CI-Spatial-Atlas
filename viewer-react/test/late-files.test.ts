/**
 * Their own map can be open before the globe is ready, and before the files that this device keeps are
 * back. Whoever has opened something by then goes on with it, and nothing leaves Atlas without those files.
 * The whole app runs here, with stand-ins for the globe and for the parts that ask a page for more than the
 * nodes of mount.ts have.
 */
import 'cesium'; // Before the stand-ins for a page, which it would take for a real one.
import { readFileSync } from 'node:fs';
import { createElement, useEffect, useLayoutEffect } from 'react';
import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import { all, click, mount, settle, words } from './mount.js';

const WALK = `<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><wpt lat="37.8" lon="-122.5">
  <time>2026-05-16T15:00:00Z</time><name>Baker Beach</name></wpt></gpx>`;
let bringBack!: (files: { fileName: string; text: string }[]) => void;
/** Atlas goes on without the globe, which frames the map here as a globe would. */
let globeOff!: () => void;
/** Runs each time that Atlas has drawn itself, before its effects. */
let whenDrawn: (() => void) | undefined;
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
vi.mock('../src/ui/TimeMachine.js', () => ({ TimeMachine: () => null }));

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
const STORY = readFileSync(new URL('../public/stories/world-postcards.json', import.meta.url), 'utf8');
for (const [name, value] of Object.entries({
  window: globalThis, self: globalThis, location: new URL('https://localhost/'), localStorage: storage, sessionStorage: storage,
  history: { replaceState() {}, state: null }, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
  requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16), cancelAnimationFrame: clearTimeout,
  MutationObserver: Observer, ResizeObserver: Observer, IntersectionObserver: Observer,
  document: Object.assign(new EventTarget(), element(), {
    visibilityState: 'visible', body: element(), head: element(), documentElement: element(), createElement: element,
  }),
  fetch: async (what: unknown) => {
    if (String(what).includes('world-postcards.json')) return new Response(STORY);
    throw new TypeError('Failed to fetch');
  },
})) vi.stubGlobal(name, value);
const { AtlasApp } = await import('../src/AtlasApp.js');

beforeEach(() => { kept.clear(); whenDrawn = undefined; });
afterAll(() => vi.unstubAllGlobals());

const until = (check: () => void) => vi.waitFor(check, { timeout: 30_000 });
const LOADING = 'Loading your files…';

/** Goes from the sample to the person's own map, whose files are still out. */
async function ownMap() {
  const app = mount(createElement(AtlasApp));
  const says = () => words(app.page);
  const button = (name: string) => all(app.page, 'button').find((b) => (b.props['aria-label'] ?? words(b).trim()).startsWith(name));
  const press = async (name: string) => { await until(() => expect(button(name), name).toBeDefined()); click(button(name)!); };
  await press('Start my own map');
  expect(says()).toContain(LOADING);
  return { ...app, says, button, press };
}

it('keeps the open panel when the globe and the files come, and exports nothing before', async () => {
  const { says, button, press, unmount } = await ownMap();
  await press('Open a file');
  expect(says()).toContain('Take data out');
  globeOff();
  await until(() => expect(says()).toContain('The map is off.'));
  await settle();
  expect(says()).toContain('Take data out');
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
  await until(() => expect(says()).toContain('The map is off.'));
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
  await until(() => expect(says()).toContain('The map is off.'));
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
