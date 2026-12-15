import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { attachPhotorealisticTiles } from '../src/renderers/CesiumStoryViewer.js';

function setup() {
  const scene = {
    globe: { show: true },
    primitives: { add: vi.fn(), remove: vi.fn() },
    requestRender: vi.fn(),
  };
  const viewer = { scene, isDestroyed: () => false } as unknown as Cesium.Viewer;
  const tileset = {
    tileVisible: new Cesium.Event(),
    initialTilesLoaded: new Cesium.Event(),
  } as unknown as Cesium.Cesium3DTileset;
  return { scene, viewer, tileset };
}

describe('Google 3D Tiles surface fallback', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('keeps the globe visible until the first view has real tiles, then restores it on removal', () => {
    const { scene, viewer, tileset } = setup();
    const unavailable = vi.fn();
    const detach = attachPhotorealisticTiles(viewer, tileset, unavailable, 1000);
    expect(scene.globe.show).toBe(true);
    tileset.tileVisible.raiseEvent();
    tileset.initialTilesLoaded.raiseEvent();
    expect(scene.globe.show).toBe(false);
    detach();
    expect(scene.globe.show).toBe(true);
    expect(scene.primitives.remove).toHaveBeenCalledWith(tileset);
    expect(unavailable).not.toHaveBeenCalled();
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

  it('leaves the globe up and reports a stalled initial view', () => {
    vi.useFakeTimers();
    const { scene, viewer, tileset } = setup();
    const unavailable = vi.fn();
    attachPhotorealisticTiles(viewer, tileset, unavailable, 1000);
    vi.advanceTimersByTime(1000);
    expect(scene.globe.show).toBe(true);
    expect(unavailable).toHaveBeenCalledOnce();
    expect(tileset.initialTilesLoaded.numberOfListeners).toBe(0);
  });
});
