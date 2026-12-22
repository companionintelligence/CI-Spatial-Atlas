/**
 * A map file that another app opens in Atlas, while Atlas has no map to put it on. The app gives the
 * file away only once, so nobody may ask for it before there is one.
 */
import 'cesium'; // Before the stand-ins for a page, which it would take for a real one.
import { createElement } from 'react';
import { afterAll, expect, it, vi } from 'vitest';
import { mount, words } from './mount.js';

const heard: string[] = [];
const element = (): Record<string, unknown> => ({
  addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, appendChild() {}, append() {}, remove() {},
  classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, dataset: {}, style: { setProperty() {}, removeProperty() {} },
  querySelector: () => null, querySelectorAll: () => [], contains: () => false, getContext: () => null,
});
class Observer { observe() {} disconnect() {} }

const page = new EventTarget();
for (const [name, value] of Object.entries({
  window: globalThis, self: globalThis, location: new URL('https://localhost/?memory=https://memory.invalid/api'),
  history: { replaceState() {}, state: null }, innerWidth: 412, innerHeight: 860, devicePixelRatio: 1,
  matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
  requestAnimationFrame: (draw: () => void) => setTimeout(draw, 16), cancelAnimationFrame: clearTimeout,
  MutationObserver: Observer, ResizeObserver: Observer, IntersectionObserver: Observer,
  document: Object.assign(new EventTarget(), element(), {
    visibilityState: 'visible', body: element(), head: element(), documentElement: element(), createElement: element,
  }),
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: {
    AtlasShell: { addListener: async (event: string) => { heard.push(event); return { remove() {} }; }, setBack: async () => {} },
  } },
  fetch: async () => { throw new TypeError('Failed to fetch'); },
})) vi.stubGlobal(name, value);
afterAll(() => vi.unstubAllGlobals());

it('stays with the app while the Memory cannot be reached', async () => {
  const { AtlasApp } = await import('../src/AtlasApp.js');
  const app = mount(createElement(AtlasApp));
  await vi.waitFor(() => expect(words(app.page)).toMatch(/Couldn’t reach/), { timeout: 20_000 });
  expect(words(app.page)).toContain('Try again');
  // Other events are listened for already, so the app would hear of a file.
  expect(heard).toContain('back');
  expect(heard).not.toContain('fileOpened');
  app.unmount();
}, 60_000);
