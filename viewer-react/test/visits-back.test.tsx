/** Android's Back in the review of room visits, which main.tsx shows in place of the map and its own answer to Back. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SpatialVisits } from '../src/spatial/SpatialVisits.js';
import { mount } from './mount.js';

vi.mock('../src/spatial/explorer.js', () => ({ mountExplorer: () => () => {}, mountFileReview: () => () => {} }));

class Dialog extends EventTarget {}
let dialogs: Dialog[];
let back: (() => void) | undefined;
let app: { leave: ReturnType<typeof vi.fn>; setBack: ReturnType<typeof vi.fn>; addListener: unknown };
let location: URL & { reload: ReturnType<typeof vi.fn> };
beforeEach(() => {
  dialogs = [];
  location = Object.assign(new URL('https://localhost/#spatial-file'), { reload: vi.fn() });
  const window = Object.assign(new EventTarget(), { location, top: null as unknown });
  window.top = window;
  vi.stubGlobal('window', window);
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', { state: null, replaceState: vi.fn() });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('HTMLDialogElement', Dialog);
  vi.stubGlobal('document', { body: {}, querySelectorAll: () => dialogs });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  app = {
    leave: vi.fn(async () => {}),
    setBack: vi.fn(async () => {}),
    addListener: (_: 'back', listener: () => void) => {
      back = listener;
      return { remove: () => { back = undefined; } };
    },
  };
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { AtlasShell: app } });
});
afterEach(() => vi.unstubAllGlobals());

it.each(['#spatial', '#spatial-file'])('goes from %s to the map, and does not leave the app', async (hash) => {
  const { unmount } = mount(<SpatialVisits hash={hash}/>);
  // The map may have left the gesture to Android before.
  expect(app.setBack.mock.calls).toEqual([[{ enabled: true }]]);
  back!();
  expect(history.replaceState).toHaveBeenLastCalledWith(null, '', '/');
  expect(location.reload).toHaveBeenCalledOnce();
  expect(app.leave).not.toHaveBeenCalled();
  unmount();
  await vi.waitFor(() => expect(back).toBeUndefined());
});

it('closes an open dialog first', () => {
  const { unmount } = mount(<SpatialVisits hash="#spatial"/>);
  const dialog = new Dialog();
  dialog.addEventListener('cancel', () => { dialogs = []; });
  dialogs = [dialog];
  back!();
  expect(dialogs).toEqual([]);
  expect(location.reload).not.toHaveBeenCalled();
  back!();
  expect(location.reload).toHaveBeenCalledOnce();
  expect(app.leave).not.toHaveBeenCalled();
  unmount();
});
