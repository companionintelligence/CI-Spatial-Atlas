/** Against the tile library itself: what it does on its own is the reason for `tileQueue.ts`. */
import { PerspectiveCamera } from 'three';
import { XYZTilesPlugin } from '3d-tiles-renderer/plugins';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadInSession, retryFailedTiles } from '../src/renderers/xr/tileQueue.js';

/** Frames that come only when the test says so. */
function frames() {
  const waiting = new Map<number, () => void>();
  let handle = 0;
  return {
    requestAnimationFrame(callback: () => void) { waiting.set(++handle, callback); return handle; },
    cancelAnimationFrame(which: number) { waiting.delete(which); },
    next() {
      const due = [...waiting.values()];
      waiting.clear();
      for (const callback of due) callback();
    },
  };
}

let page: ReturnType<typeof frames>;
let tiles: TilesRenderer;
const inside = () => tiles as unknown as { root: unknown; stats: { failed: number } };
/** Without a connection. At first there is one picture to ask for, of the whole Earth. */
const fetch = vi.fn();
const failed = () => vi.waitFor(() => expect(inside().stats.failed).toBe(1));

beforeEach(async () => {
  page = frames();
  fetch.mockReset().mockRejectedValue(new TypeError('Failed to fetch'));
  vi.stubGlobal('window', { location: { href: 'https://atlas.example.org/' } });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('requestAnimationFrame', page.requestAnimationFrame);
  vi.stubGlobal('cancelAnimationFrame', page.cancelAnimationFrame);
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {});

  tiles = new TilesRenderer('https://tiles.example.org/{z}/{x}/{y}.jpg');
  tiles.registerPlugin(new XYZTilesPlugin({ levels: 3, shape: 'ellipsoid', useRecommendedSettings: false }));
  const camera = new PerspectiveCamera(60, 1, 1e5, 1e8);
  camera.position.set(2e7, 0, 0);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  tiles.setCamera(camera);
  tiles.setResolution(camera, 1000, 1000);
  tiles.update();
  await vi.waitFor(() => expect(inside().root).toBeTruthy());
});
afterEach(() => {
  tiles.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('loads the map in VR, where the window may get no frames, and on the page once VR has ended', async () => {
  const session = Object.assign(new EventTarget(), frames());
  const back = loadInSession(session as unknown as XRSession);
  tiles.update();
  page.next();
  expect(fetch).not.toHaveBeenCalled();
  session.next();
  expect(fetch).toHaveBeenCalledOnce();
  await failed();

  session.dispatchEvent(new Event('end'));
  retryFailedTiles(tiles);
  tiles.update();
  page.next();
  expect(fetch).toHaveBeenCalledTimes(2);
  back();
});

it('asks for a picture that failed only when it is told to', async () => {
  tiles.update();
  page.next();
  await failed();
  tiles.update();
  page.next();
  expect(fetch).toHaveBeenCalledOnce();

  retryFailedTiles(tiles);
  tiles.update();
  page.next();
  expect(fetch).toHaveBeenCalledTimes(2);
});
