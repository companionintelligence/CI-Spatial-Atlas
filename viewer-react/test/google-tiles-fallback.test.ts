import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { attachOsmBuildings, attachPhotorealisticTiles } from '../src/renderers/CesiumStoryViewer.js';

function setup() {
  const style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  const creditDisplay = {
    addStaticCredit: vi.fn(), removeStaticCredit: vi.fn(),
    container: { closest: () => ({ style }) },
  };
  const scene = {
    mode: Cesium.SceneMode.SCENE3D,
    postRender: new Cesium.Event(),
    globe: { show: true },
    primitives: { add: vi.fn(), remove: vi.fn() },
    requestRender: vi.fn(),
  };
  const viewer = { scene, creditDisplay, isDestroyed: () => false } as unknown as Cesium.Viewer;
  const mesh = {
    tilesLoaded: false,
    tileFailed: new Cesium.Event(),
    tileVisible: new Cesium.Event(),
    initialTilesLoaded: new Cesium.Event(),
  };
  const render = (visible: boolean, loaded: boolean) => {
    if (visible) mesh.tileVisible.raiseEvent();
    mesh.tilesLoaded = loaded;
    scene.postRender.raiseEvent();
  };
  const tileset = mesh as unknown as Cesium.Cesium3DTileset;
  return { scene, viewer, tileset, render, creditDisplay, style };
}

describe('Google 3D Tiles surface fallback', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the globe visible until the first view has real tiles, then restores it on removal', () => {
    const { scene, viewer, tileset, render, creditDisplay } = setup();
    const unavailable = vi.fn();
    const detach = attachPhotorealisticTiles(viewer, tileset, unavailable, 1000);
    expect(scene.globe.show).toBe(true);
    render(true, false);
    expect(scene.globe.show).toBe(true);
    render(false, true);
    expect(scene.globe.show).toBe(true);
    expect(creditDisplay.addStaticCredit).not.toHaveBeenCalled();
    render(true, true);
    expect(scene.globe.show).toBe(false);
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(tileset.tileVisible.numberOfListeners).toBe(0);
    expect(creditDisplay.addStaticCredit).toHaveBeenCalledOnce();
    const credit = creditDisplay.addStaticCredit.mock.calls[0]![0];
    expect(credit).toMatchObject({ html: 'Google Maps', showOnScreen: true });
    detach();
    expect(creditDisplay.removeStaticCredit).toHaveBeenCalledWith(credit);
    expect(tileset.tileFailed.numberOfListeners).toBe(0);
    expect(scene.globe.show).toBe(true);
    expect(scene.primitives.remove).toHaveBeenCalledWith(tileset);
    expect(unavailable).not.toHaveBeenCalled();
  });

  it('activates a later visible frame when the one-shot event arrived before any mesh', () => {
    vi.useFakeTimers();
    const { scene, viewer, tileset, render } = setup();
    const unavailable = vi.fn();
    const detach = attachPhotorealisticTiles(viewer, tileset, unavailable, 1000);
    tileset.initialTilesLoaded.raiseEvent();
    render(false, true);
    expect(scene.globe.show).toBe(true);
    scene.mode = Cesium.SceneMode.MORPHING;
    render(true, true);
    expect(scene.globe.show).toBe(true);
    scene.mode = Cesium.SceneMode.SCENE3D;
    render(true, true);
    vi.advanceTimersByTime(1000);
    expect(scene.globe.show).toBe(false);
    expect(unavailable).not.toHaveBeenCalled();
    detach();
  });

  it('keeps a covered city during slow refinement but rejects partial or stale views', () => {
    vi.useFakeTimers();
    const { scene, viewer, tileset, render, creditDisplay } = setup();
    const pickEllipsoid = vi.fn(() => Cesium.Cartesian3.fromDegrees(-73.98, 40.76));
    Object.assign(viewer, { camera: { pickEllipsoid } });
    Object.assign(scene, { canvas: { clientWidth: 1600, clientHeight: 900 } });
    const height = vi.fn(() => 85 as number | undefined).mockReturnValueOnce(91).mockReturnValueOnce(undefined);
    Object.assign(tileset, { getHeight: height });
    const unavailable = vi.fn();
    const detach = attachPhotorealisticTiles(viewer, tileset, unavailable);
    render(true, false);
    expect(height).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_600);
    render(true, false);
    render(true, false);
    expect(height).toHaveBeenCalledTimes(2);
    expect(scene.globe.show).toBe(true);
    vi.advanceTimersByTime(1_100);
    render(false, false);
    expect(scene.globe.show).toBe(true);
    render(true, false);
    expect(height).toHaveBeenCalledTimes(7);
    expect(scene.globe.show).toBe(false);
    expect(creditDisplay.addStaticCredit).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(20_000);
    expect(unavailable).not.toHaveBeenCalled();
    detach();
    expect(scene.globe.show).toBe(true);
  });

  it('reserves room as the provider credits wrap and releases it on detach', () => {
    const { viewer, tileset, render, style, creditDisplay } = setup();
    const disconnect = vi.fn();
    const observe = vi.fn();
    let resize!: (entries: { contentRect: { height: number } }[]) => void;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: typeof resize) { resize = callback; }
      observe = observe;
      disconnect = disconnect;
    });
    const detach = attachPhotorealisticTiles(viewer, tileset, vi.fn());
    render(true, true);
    expect(observe).toHaveBeenCalledWith(creditDisplay.container);
    resize([{ contentRect: { height: 47.5 } }]);
    expect(style.setProperty).toHaveBeenCalledWith('--atlas-credit-height', '48px');
    resize([{ contentRect: { height: 16 } }]);
    expect(style.setProperty).toHaveBeenLastCalledWith('--atlas-credit-height', '26px');
    detach();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(style.removeProperty).toHaveBeenCalledWith('--atlas-credit-height');
  });

  it.each([401, 403, 429])('restores imagery on a child tile denial (%s) without echoing the URL', async status => {
    const { scene, viewer, tileset, render } = setup();
    const unavailable = vi.fn();
    attachPhotorealisticTiles(viewer, tileset, unavailable);
    render(true, true);
    tileset.tileFailed.raiseEvent({ message: 'Request has failed. Status Code: 404' });
    await Promise.resolve();
    expect(unavailable).not.toHaveBeenCalled();
    const error = { url: 'https://provider.test/private', message: 'Status Code: ' + status + ' /private' };
    tileset.tileFailed.raiseEvent(error);
    tileset.tileFailed.raiseEvent(error);
    await Promise.resolve();
    expect(scene.globe.show).toBe(true);
    expect(unavailable).toHaveBeenCalledOnce();
    expect(unavailable).toHaveBeenCalledWith(expect.stringMatching(status === 429 ? /limit/ : /billing/));
    expect(unavailable.mock.calls[0]![0]).not.toContain('private');
  });

  it('does not hide the globe when initial loading finishes without a visible tile', () => {
    vi.useFakeTimers();
    const { scene, viewer, tileset } = setup();
    const unavailable = vi.fn();
    attachPhotorealisticTiles(viewer, tileset, unavailable, 1000);
    tileset.initialTilesLoaded.raiseEvent();
    expect(scene.globe.show).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(scene.primitives.remove).toHaveBeenCalledWith(tileset);
    expect(unavailable).toHaveBeenCalledOnce();
  });

  it('drops a queued failure if the reader turns off buildings first', async () => {
    const { scene, viewer, tileset, render } = setup();
    const unavailable = vi.fn();
    const detach = attachPhotorealisticTiles(viewer, tileset, unavailable);
    render(true, true);
    tileset.tileFailed.raiseEvent({ message: 'Request has failed. Status Code: 403' });
    detach();
    await Promise.resolve();
    expect(unavailable).not.toHaveBeenCalled();
    expect(scene.primitives.remove).toHaveBeenCalledOnce();
  });

  it('leaves the globe up and reports a stalled initial view', () => {
    vi.useFakeTimers();
    const { scene, viewer, tileset } = setup();
    const unavailable = vi.fn();
    attachPhotorealisticTiles(viewer, tileset, unavailable, 1000);
    vi.advanceTimersByTime(1000);
    expect(scene.globe.show).toBe(true);
    expect(unavailable).toHaveBeenCalledOnce();
    expect(tileset.tileVisible.numberOfListeners).toBe(0);
    expect(tileset.tileFailed.numberOfListeners).toBe(0);
    expect(scene.postRender.numberOfListeners).toBe(0);
  });
});

describe('OpenStreetMap building fallback', () => {
  it('overlays terrain without enabling Google branding or hiding the globe', () => {
    const { viewer, scene, creditDisplay, tileset } = setup();
    const detach = attachOsmBuildings(viewer, tileset, vi.fn());
    expect(scene.globe.show).toBe(true);
    expect(scene.primitives.add).toHaveBeenCalledWith(tileset);
    expect(creditDisplay.addStaticCredit).not.toHaveBeenCalled();
    detach();
    detach();
    expect(scene.primitives.remove).toHaveBeenCalledTimes(1);
    expect(tileset.tileFailed.numberOfListeners).toBe(0);
  });
  it('returns to terrain exactly once after a denial but permits a local gap', async () => {
    const { viewer, scene, tileset } = setup();
    const failed = vi.fn();
    const detach = attachOsmBuildings(viewer, tileset, failed);
    tileset.tileFailed.raiseEvent({ message: 'Status Code: 404' });
    await Promise.resolve();
    expect(failed).not.toHaveBeenCalled();
    for (let i = 0; i < 2; i++) tileset.tileFailed.raiseEvent({ message: 'Status Code: 403' });
    await Promise.resolve();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(scene.globe.show).toBe(true);
    expect(scene.primitives.remove).toHaveBeenCalledTimes(1);
    detach();
  });
});
