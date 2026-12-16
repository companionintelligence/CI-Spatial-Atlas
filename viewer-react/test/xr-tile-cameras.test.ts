import { describe, expect, it, vi } from 'vitest';
import { PerspectiveCamera } from 'three';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { syncTileCameras } from '../src/renderers/xr/tileCameras.js';

describe('XR tile LOD cameras', () => {
  it('uses both headset eyes and their viewports, then restores the flat camera', () => {
    const flat = new PerspectiveCamera();
    const left = Object.assign(new PerspectiveCamera(), { viewport: { z: 960, w: 1100 } });
    const right = Object.assign(new PerspectiveCamera(), { viewport: { z: 960, w: 1100 } });
    const tiles = new TilesRenderer();
    vi.spyOn(tiles, 'setCamera');
    vi.spyOn(tiles, 'deleteCamera');
    vi.spyOn(tiles, 'setResolution');

    expect(syncTileCameras(tiles, flat, null, { width: 1200, height: 800 })).toBe(1);
    expect(syncTileCameras(tiles, flat, [left, right], { width: 1920, height: 1100 })).toBe(2);
    expect(tiles.deleteCamera).toHaveBeenCalledWith(flat);
    expect(tiles.setResolution).toHaveBeenCalledWith(left, 960, 1100);
    expect(tiles.setResolution).toHaveBeenCalledWith(right, 960, 1100);
    expect(syncTileCameras(tiles, flat, [left, right], { width: 1920, height: 1100 })).toBe(2);
    expect(tiles.setCamera).toHaveBeenCalledTimes(3);
    expect(syncTileCameras(tiles, flat, null, { width: 1200, height: 800 })).toBe(1);
    expect(tiles.deleteCamera).toHaveBeenCalledWith(left);
    expect(tiles.deleteCamera).toHaveBeenCalledWith(right);
    tiles.dispose();
  });

  it('registers unchanged eyes on the replacement globe after a late frame from the old provider', () => {
    const outgoing = new TilesRenderer();
    const incoming = new TilesRenderer();
    const flat = new PerspectiveCamera();
    const eyes = [new PerspectiveCamera(), new PerspectiveCamera()];
    const size = { width: 1440, height: 820 };
    syncTileCameras(outgoing, flat, eyes, size);
    syncTileCameras(incoming, flat, eyes, size);
    // Simulate an already queued WebXR frame on the old renderer.
    syncTileCameras(outgoing, flat, null, size);
    syncTileCameras(incoming, flat, eyes, size);
    expect(incoming.cameras).toEqual(eyes);
    expect(outgoing.cameras).toEqual([flat]);
    outgoing.dispose();
    incoming.dispose();
  });
});
