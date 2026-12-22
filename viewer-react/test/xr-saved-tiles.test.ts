import { afterEach, describe, expect, it, vi } from 'vitest';
import { TilesRenderer } from '3d-tiles-renderer/three';
import { isMapPack, type MapPack } from '../src/offline/maps.js';
import { savedTilesPlugin } from '../src/renderers/xr/savedTiles.js';
import { failedTileSource, isPhotorealSource, isSavedSource, nextAutoTileSource, tilePolicy } from '../src/renderers/xr/tilePolicy.js';

function area(lat: number, lon: number): MapPack {
  const levels = Array.from({ length: 14 }, (_, z) => {
    const n = 2 ** z;
    const x = Math.floor((lon + 180) / 360 * n);
    const y = Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n);
    return { z, xMin: x, xMax: x, yMin: y, yMax: y };
  });
  return {
    id: '00000000-0000-4000-8000-aabbccddeeff', lat, lon, levels, radiusKm: 2,
    tiles: levels.length, bytes: 123456, createdAt: '2026-12-16T09:00:00Z',
  };
}

afterEach(() => vi.unstubAllGlobals());

describe('saved XR maps', () => {
  it('keeps the selected pack after a URL override, a zoom, a local failure or a late online error', () => {
    const pack = area(37.78, -122.42);
    for (const wanted of [null, 'satellite', 'google', 'ion-google']) {
      const policy = tilePolicy(wanted, true, true, pack);
      expect(policy).toEqual({ source: pack, hybrid: false, near: null, backup: null });
      expect(isSavedSource(policy.source)).toBe(true);
      expect(isPhotorealSource(policy.source)).toBe(false);
      expect(nextAutoTileSource(policy.source, 1, 'google')).toBe(pack);
      expect(nextAutoTileSource(policy.source, 5000, 'ion-google')).toBe(pack);
      expect(failedTileSource(policy, pack, true)).toBe(policy);
      expect(failedTileSource(policy, 'google', true)).toBe(policy);
    }
  });

  it.each([[37.78, -122.42], [-33.9, 151.2]])('only constructs local XYZ nodes for %d, %d, north first', async (lat, lon) => {
    vi.stubGlobal('window', { location: { href: 'https://atlas.test/?renderer=xr' } });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const pack = area(lat, lon);
    expect(isMapPack(pack)).toBe(true);
    type Node = { content: { uri: string }; children: Node[]; boundingVolume: { region: number[] } };
    const plugin = savedTilesPlugin(pack) as ReturnType<typeof savedTilesPlugin> & {
      loadRootTileset(): Promise<{ root: Node }>;
      expandChildren(tile: Node): void;
      tiling: { maxLevel: number; getLevel(z: number): { tilePixelWidth: number; tilePixelHeight: number } };
    };
    const tiles = new TilesRenderer();
    tiles.registerPlugin(plugin);
    try {
      const { root } = await plugin.loadRootTileset();
      expect(plugin.tiling.maxLevel).toBe(13);
      let node = root;
      for (const { z, xMin, yMin } of pack.levels) {
        expect(node.children).toHaveLength(1);
        node = node.children[0]!;
        expect(node.content.uri).toBe(`/offline-maps/${pack.id}/${z}/${xMin}/${yMin}.webp`);
        expect(plugin.tiling.getLevel(z)).toMatchObject({ tilePixelWidth: 512, tilePixelHeight: 512 });
        const [west, south, east, north] = node.boundingVolume.region;
        // A coarse parent must not cover the surrounding world texture.
        expect(east - west).toBeLessThan(0.001);
        expect(north - south).toBeLessThan(0.001);
        expect(lon * Math.PI / 180).toBeGreaterThanOrEqual(west!);
        expect(lon * Math.PI / 180).toBeLessThanOrEqual(east!);
        expect(lat * Math.PI / 180).toBeGreaterThanOrEqual(south!);
        expect(lat * Math.PI / 180).toBeLessThanOrEqual(north!);
        if (z < 13) plugin.expandChildren(node);
      }
      expect(plugin.createChild(0, 0, 14)).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      tiles.dispose();
    }
  });
});
