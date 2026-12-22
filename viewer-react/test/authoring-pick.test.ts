import * as Cesium from 'cesium';
import { describe, expect, it, vi } from 'vitest';
import { pickGlobePoint } from '../src/authoring/pick.js';

/** A globe seen from so far away that its flat tiles lie 1.4 km below the ellipsoid. */
function viewer(terrainProvider: unknown, show = true) {
  return {
    isDestroyed: () => false,
    terrainProvider,
    camera: {
      getPickRay: () => new Cesium.Ray(),
      pickEllipsoid: () => Cesium.Cartesian3.fromDegrees(42.3, 24.28),
    },
    scene: {
      globe: { show, ellipsoid: Cesium.Ellipsoid.WGS84, pick: vi.fn(() => Cesium.Cartesian3.fromDegrees(42.3, 24.28, -1403)) },
      pickPositionSupported: true,
      pickPosition: () => Cesium.Cartesian3.fromDegrees(42.3, 24.28, 612),
    },
  } as unknown as Cesium.Viewer;
}
const pixel = new Cesium.Cartesian2(200, 300);

describe('the place under a click', () => {
  it('is on the ground, not on a coarse tile below it, when the map has no terrain', () => {
    const picked = pickGlobePoint(viewer(new Cesium.EllipsoidTerrainProvider()), pixel)!;
    expect(picked.point.height).toBe(0);
    expect(picked.point.lon).toBeCloseTo(42.3, 9);
    expect(picked.point.lat).toBeCloseTo(24.28, 9);
  });

  it('has the height of the terrain where there is one, and of a building where the globe is hidden', () => {
    expect(pickGlobePoint(viewer({}), pixel)).toMatchObject({ via: 'globe', point: { height: expect.closeTo(-1403, 3) } });
    expect(pickGlobePoint(viewer(new Cesium.EllipsoidTerrainProvider(), false), pixel)).toMatchObject({ via: 'depth', point: { height: expect.closeTo(612, 3) } });
  });

  it('is nothing beside the globe', () => {
    const v = viewer(new Cesium.EllipsoidTerrainProvider());
    v.camera.pickEllipsoid = () => undefined;
    expect(pickGlobePoint(v, pixel)).toBeNull();
  });
});
