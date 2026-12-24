/** Escape, and Android's Back, close the More menu and nothing behind it. */
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Rail } from '../src/ui/Shell.js';
import { all, mount } from './mount.js';

afterEach(() => vi.unstubAllGlobals());

class Key extends Event {
  constructor(readonly key: string) { super('keydown', { bubbles: true }); }
}

it('takes Escape only while the menu is open, before anything else hears it', () => {
  const page = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', new EventTarget());
  const none = () => {};
  // A note, a stop or a drawing that was opened before the menu.
  const behind = vi.fn();
  const rail = mount(createElement(Rail, {
    onFrameAll: none, peopleOpen: false, onCollections: none, collectionsOpen: false, scrapbookCount: 0,
    onPresent: none, onInterop: none, interopOpen: false, canPresent: false, importedCount: 0,
    onDraw: none, drawing: true, onScenes: none, scenesOpen: false, sceneCount: 0, onAbout: none,
  }));
  page.addEventListener('keydown', behind);
  const menu = all(rail.page, 'details')[0]!;
  menu.open = true;

  page.dispatchEvent(new Key('Enter'));
  expect([menu.open, behind.mock.calls.length]).toEqual([true, 1]);
  page.dispatchEvent(new Key('Escape'));
  expect([menu.open, behind.mock.calls.length]).toEqual([false, 1]);
  page.dispatchEvent(new Key('Escape'));
  expect(behind).toHaveBeenCalledTimes(2);

  rail.unmount();
  menu.open = true;
  page.dispatchEvent(new Key('Escape'));
  expect(menu.open).toBe(true);
});
