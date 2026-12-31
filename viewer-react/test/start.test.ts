/** The start of the page (src/main.tsx) and of /headset/, with stand-ins for the map and for what is read before it. */
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const start = vi.hoisted(() => ({
  render: vi.fn(), loadCesium: vi.fn(async () => {}), restore: vi.fn(async () => {}), keep: vi.fn(),
  /** Whether anything in this file has loaded the story package. */
  storyPackage: false,
}));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: start.render }) }));
vi.mock('../src/cesiumRuntime.js', () => ({ loadCesium: start.loadCesium }));
vi.mock('../src/mapApp.js', () => ({ MapApp: function MapApp() { return null; } }));
vi.mock('../src/room-replay/AtlasReplay.js', () => ({ AtlasReplay: function AtlasReplay() { return null; } }));
vi.mock('../src/spatial/SpatialVisits.js', () => ({ SpatialVisits: function SpatialVisits() { return null; } }));
vi.mock('../src/native/keptData.js', () => ({ restoreKeptData: start.restore, keepData: start.keep }));
vi.mock('../src/renderers/rendererForDevice.js', () => ({ rendererForDevice: async () => 'cesium' }));
vi.mock('../src/renderers/xr/HeadsetApp.js', () => ({ HeadsetApp: function HeadsetApp() { return null; } }));
vi.mock('@companion-atlas/story', async (original) => { start.storyPackage = true; return original<object>(); });

const tab = new Map<string, string>();
beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  tab.clear();
  vi.stubGlobal('document', { getElementById: () => ({}), addEventListener: () => {} });
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { search: '', reload: vi.fn() } }));
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => tab.get(key) ?? null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The name of the view inside the wrappers that main.tsx puts around each. */
function shown(): string {
  let view = start.render.mock.lastCall![0] as ReactElement<{ children?: ReactNode }>;
  while (isValidElement(view.props.children)) view = view.props.children as typeof view;
  return (view.type as { name: string }).name;
}

it('loads the room replay without opening a saved workspace or a globe', async () => {
  window.location.search = '?roomReplay=1';
  await import('../src/main.js');
  await vi.waitFor(() => expect(shown()).toBe('AtlasReplay'));
  expect(start.loadCesium).not.toHaveBeenCalled();
  expect(start.restore).not.toHaveBeenCalled();
});

it('opens a room handoff without booting the full history viewer or globe', async () => {
  window.location.hash = '#spatial?before=' + 'a'.repeat(32) + '&after=' + 'b'.repeat(32);
  await import('../src/main.js');
  await vi.waitFor(() => expect(shown()).toBe('SpatialVisits'));
  expect(start.loadCesium).not.toHaveBeenCalled();
});

it('keeps a shared review isolated from saved history and workspaces', async () => {
  window.location.hash = '#spatial-review?from=https%3A%2F%2Fmemory.example';
  await import('../src/main.js');
  await vi.waitFor(() => expect(shown()).toBe('SpatialVisits'));
  expect(start.loadCesium).not.toHaveBeenCalled();
  expect(start.restore).not.toHaveBeenCalled();
  expect(start.keep).not.toHaveBeenCalled();
});

it.each([
  ['the page', () => import('../src/main.js')],
  ['the headset page', () => import('../src/renderers/xr/headsetMain.js')],
])('loads %s again for a link that brings a new token to the same tab', async (_, open) => {
  await open();
  const follow = (hash: string) => { window.location.hash = hash; window.dispatchEvent(new Event('hashchange')); };
  follow('#map');
  expect(window.location.reload).not.toHaveBeenCalled();
  follow('#token=newer');
  expect(window.location.reload).toHaveBeenCalledOnce();
});

it('starts without the story package, which comes with the map', async () => {
  // Otherwise the first page load would have to wait for all of it.
  await import('../src/main.js');
  await vi.waitFor(() => expect(shown()).toBe('MapApp'));
  expect(start.storyPackage).toBe(false);
});

it('opens the map when the text is back, however long the app takes', async () => {
  vi.useFakeTimers();
  let back!: () => void;
  start.restore.mockReturnValueOnce(new Promise((resolve) => { back = resolve; }));
  await import('../src/main.js');
  await vi.advanceTimersByTimeAsync(9_000);
  expect(start.render).not.toHaveBeenCalled();
  back();
  await vi.advanceTimersByTimeAsync(0);
  expect(shown()).toBe('MapApp');
  expect(start.keep).toHaveBeenCalledOnce();
});

it('opens the map when the text can’t be put back, and copies nothing over it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  start.restore.mockRejectedValueOnce(new Error('Storage is refused.'));
  await import('../src/main.js');
  await vi.waitFor(() => expect(shown()).toBe('MapApp'), 20_000);
  expect(start.keep).not.toHaveBeenCalled();
});

it('asks before it loads the map when the last page ended while it opened the added files', async () => {
  tab.set('atlas.opening-files', '1');
  await import('../src/main.js');
  await vi.waitFor(() => expect(shown()).toBe('AppStopped'), 20_000);
  expect(start.loadCesium).not.toHaveBeenCalled();
});
