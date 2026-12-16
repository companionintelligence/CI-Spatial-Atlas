import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { changeMap, coversPlace, isMapPack, readMaps, rememberMap, type MapPack } from '../src/offline/maps.js';
import { packImagery } from '../src/offline/imagery.js';

const area: MapPack = {
  id: '25020e23-d4d8-4c35-9161-38be4f82eb2d',
  lat: 64.1417, lon: -21.9266, radiusKm: 2, bytes: 688114, tiles: 14, createdAt: '2026-12-16T12:00:00Z',
  levels: Array.from({ length: 13 }, (_, z) => {
    const scale = 2 ** (12 - z);
    return { z, xMin: Math.floor(1798 / scale), xMax: Math.floor(1798 / scale),
      yMin: Math.floor(1088 / scale), yMax: Math.floor(1089 / scale) };
  }),
};
afterEach(() => vi.unstubAllGlobals());

describe('self-hosted Atlas maps', () => {
  it('uses the saved resolution, exact local footprint and visible credit when a region lacks zoom 13', () => {
    expect(isMapPack(area)).toBe(true);
    expect(coversPlace(area, area.lat, area.lon)).toBe(true);
    expect(coversPlace(area, 5.55, -0.2)).toBe(false);
    expect(coversPlace(area, null, null)).toBe(false);
    const imagery = packImagery(area).create!() as Cesium.UrlTemplateImageryProvider;
    expect(imagery.maximumLevel).toBe(12);
    expect(imagery.url).toBe('/offline-maps/' + area.id + '/{z}/{x}/{y}.webp');
    expect(imagery.tileWidth).toBe(512);
    expect(imagery.credit?.showOnScreen).toBe(true);
    expect(imagery.credit?.html).toContain('Mapterhorn');
    const rectangle = imagery.rectangle;
    const scheme = imagery.tilingScheme;
    for (const level of area.levels) {
      const nw = scheme.positionToTileXY(Cesium.Rectangle.northwest(rectangle), level.z);
      const se = scheme.positionToTileXY(Cesium.Rectangle.southeast(rectangle), level.z);
      expect(nw).toMatchObject({ x: level.xMin, y: level.yMin });
      expect(se).toMatchObject({ x: level.xMax, y: level.yMax });
    }
  });

  it('rejects path injection, bogus levels, invalid coordinates and non-map HTML', async () => {
    for (const changes of [{ id: '../private' }, { lat: NaN }, { lon: 182 }, { radiusKm: -10 },
      { levels: [] }, { levels: area.levels.map(l => ({ ...l, xMin: -1 })) }]) {
      expect(isMapPack({ ...area, ...changes })).toBe(false);
    }
    vi.stubGlobal('fetch', async () => new Response('<html>'));
    await expect(readMaps()).rejects.toThrow();
  });

  it('refuses to send a key over insecure transport and never saves the key', async () => {
    const fetch = vi.fn(async () => Response.json(area));
    const setItem = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('localStorage', { setItem });
    vi.stubGlobal('window', { isSecureContext: false });
    const input = { lat: area.lat, lon: area.lon, radiusKm: area.radiusKm };
    const key = crypto.randomUUID();
    await expect(changeMap(key, input)).rejects.toThrow(/HTTPS/);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('window', { isSecureContext: true });
    await expect(changeMap('invalid', input)).rejects.toThrow(/key/);
    expect(fetch).not.toHaveBeenCalled();
    rememberMap(await changeMap(key, input));
    expect(fetch).toHaveBeenCalledWith('/offline-maps/', expect.objectContaining({
      method: 'POST', redirect: 'error', body: JSON.stringify(input),
    }));
    expect(setItem).toHaveBeenCalledWith(expect.any(String), JSON.stringify(area));
    expect(JSON.stringify(setItem.mock.calls)).not.toContain(key);
  });
});
