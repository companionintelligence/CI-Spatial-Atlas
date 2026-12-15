import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { syncTileCameras } from '../src/renderers/xr/tileCameras.js';

describe('XR tile LOD cameras', () => {
  it('uses both headset eyes and their viewports, then restores the flat camera', () => {
    const flat = new PerspectiveCamera();
    const left = Object.assign(new PerspectiveCamera(), { viewport: { z: 960, w: 1100 } });
    const right = Object.assign(new PerspectiveCamera(), { viewport: { z: 960, w: 1100 } });
    const tiles = { setCamera: vi.fn(() => true), deleteCamera: vi.fn(() => true), setResolution: vi.fn(() => true) };
    const registered = new Set<PerspectiveCamera>();

    expect(syncTileCameras(tiles, registered, flat, null, { width: 1200, height: 800 })).toBe(1);
    expect(syncTileCameras(tiles, registered, flat, [left, right], { width: 1920, height: 1100 })).toBe(2);
    expect(tiles.deleteCamera).toHaveBeenCalledWith(flat);
    expect(tiles.setResolution).toHaveBeenCalledWith(left, 960, 1100);
    expect(tiles.setResolution).toHaveBeenCalledWith(right, 960, 1100);
    expect(syncTileCameras(tiles, registered, flat, [left, right], { width: 1920, height: 1100 })).toBe(2);
    expect(tiles.setCamera).toHaveBeenCalledTimes(3);
    expect(syncTileCameras(tiles, registered, flat, null, { width: 1200, height: 800 })).toBe(1);
    expect(tiles.deleteCamera).toHaveBeenCalledWith(left);
    expect(tiles.deleteCamera).toHaveBeenCalledWith(right);
  });
});
