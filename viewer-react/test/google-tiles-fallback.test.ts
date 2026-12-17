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
    canvas: { clientWidth: 1280, clientHeight: 720 },
    mode: Cesium.SceneMode.SCENE3D,
    postRender: new Cesium.Event(),
    globe: { show: true, pick: vi.fn(() => undefined) },
    primitives: { add: vi.fn(), remove: vi.fn() },
    requestRender: vi.fn(),
  };
  const camera = {
    positionWC: Cesium.Cartesian3.fromDegrees(-73.98, 40.76, 680),
    getPickRay: vi.fn(() => undefined),
    pickEllipsoid: vi.fn((): Cesium.Cartesian3 | undefined => Cesium.Cartesian3.fromDegrees(-73.98, 40.76)),
  };
  const viewer = { scene, camera, creditDisplay, isDestroyed: () => false } as unknown as Cesium.Viewer;
  const mesh = {
    show: true, preloadWhenHidden: false,
    tilesLoaded: false,
    tileFailed: new Cesium.Event(),
    tileLoad: new Cesium.Event(),
    tileUnload: new Cesium.Event(),
    initialTilesLoaded: new Cesium.Event(),
    getHeight: vi.fn(() => 85),
  };
  const tile = {
    geometricError: 2, content: { trianglesLength: 100 },
    boundingSphere: new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(-73.98, 40.76, 85), 120),
  };
  // Hidden preloading raises load and unload, never tileVisible.
  const render = (resident: boolean, loaded: boolean) => {
    if (resident) mesh.tileLoad.raiseEvent(tile);
    else mesh.tileUnload.raiseEvent(tile);
    mesh.tilesLoaded = loaded;
    scene.postRender.raiseEvent();
  };
  const tileset = mesh as unknown as Cesium.Cesium3DTileset;
  return { scene, viewer, tileset, render, creditDisplay, style, tile, camera };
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
    const ready = vi.fn();
    const detach = attachPhotorealisticTiles(viewer, tileset, unavailable, 1000, ready);
    expect(scene.globe.show).toBe(true);
    render(true, false);
    expect(scene.globe.show).toBe(true);
    render(false, true);
    expect(scene.globe.show).toBe(true);
    expect(creditDisplay.addStaticCredit).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();
    render(true, true);
    expect(ready).toHaveBeenCalledOnce();
    expect(scene.globe.show).toBe(false);
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(tileset.tileLoad.numberOfListeners).toBe(0);
    expect(tileset.tileUnload.numberOfListeners).toBe(0);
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

  it('preloads invisibly and rejects a flat coarse parent even if it provides every height', () => {
    vi.useFakeTimers();
    const { scene, viewer, tile, tileset, render } = setup();
    const detach = attachPhotorealisticTiles(viewer, tileset, vi.fn());
    expect(tileset.show).toBe(false);
    expect(tileset.preloadWhenHidden).toBe(true);
    tile.geometricError = 1200;
    tile.boundingSphere.radius = 500_000;
    render(true, true);
    vi.advanceTimersByTime(2000);
    render(true, false);
    expect(scene.globe.show).toBe(true);
    expect(tileset.show).toBe(false);
    tile.geometricError = 2;
    tile.boundingSphere.radius = 120;
    vi.advanceTimersByTime(501);
    render(true, false);
    expect(scene.globe.show).toBe(false);
    expect(tileset.show).toBe(true);
    expect(tileset.preloadWhenHidden).toBe(false);
    detach();
  });

  it('does not promote a loaded neighboring tile or an empty tileset manifest', () => {
    vi.useFakeTimers();
    const { scene, viewer, tile, tileset, render } = setup();
    const detach = attachPhotorealisticTiles(viewer, tileset, vi.fn());
    const center = tile.boundingSphere.center;
    tile.boundingSphere.center = Cesium.Cartesian3.fromDegrees(-73.75, 40.76, 85);
    render(true, true);
    expect(scene.globe.show).toBe(true);
    tile.boundingSphere.center = center;
    tile.content.trianglesLength = 0;
    vi.advanceTimersByTime(501);
    render(true, true);
    expect(tileset.show).toBe(false);
    expect(scene.globe.show).toBe(true);
    detach();
  });

  it('allows orbital scale imagery and sky beyond the globe at the view edges', () => {
    const { scene, viewer, tile, camera, tileset, render } = setup();
    camera.positionWC = Cesium.Cartesian3.fromDegrees(-73.98, 40.76, 10_000_000);
    camera.pickEllipsoid.mockReturnValueOnce(camera.pickEllipsoid()).mockReturnValue(undefined);
    tile.geometricError = 70_000;
    const detach = attachPhotorealisticTiles(viewer, tileset, vi.fn());
    render(true, true);
    expect(tileset.show).toBe(true);
    expect(scene.globe.show).toBe(false);
    detach();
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
    expect(tileset.tileLoad.numberOfListeners).toBe(0);
    expect(tileset.tileUnload.numberOfListeners).toBe(0);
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
