import * as Cesium from 'cesium';
import { describe, expect, it, vi } from 'vitest';
import { notePointer, pickGlobePoint, pressedEntity } from '../src/authoring/pick.js';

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

describe('what a press on the map means', () => {
  /** Pins at places on the screen, and what Cesium finds exactly under the press. */
  function map(layers: Record<string, Record<string, [x: number, y: number]>>, under?: string) {
    const spots = new Map<Cesium.Cartesian3, [number, number]>();
    const sources = Object.entries(layers).map(([name, pins]) => {
      const source = new Cesium.CustomDataSource(name);
      for (const [id, at] of Object.entries(pins)) {
        const position = new Cesium.Cartesian3(spots.size + 1, 0, 0);
        spots.set(position, at);
        source.entities.add({ id, position, point: { pixelSize: 11 } });
      }
      return source;
    });
    const canvas = {} as HTMLCanvasElement;
    const find = (id: string) => sources.map((source) => source.entities.getById(id)).find(Boolean);
    const viewer = {
      isDestroyed: () => false,
      clock: { currentTime: new Cesium.JulianDate() },
      dataSources: { length: sources.length, get: (i: number) => sources[i] },
      scene: {
        canvas,
        pick: () => (under ? { id: find(under) ?? new Cesium.Entity({ id: under, polyline: {} }) } : undefined),
        cartesianToCanvasCoordinates: (position: Cesium.Cartesian3, result: Cesium.Cartesian2) => {
          const at = [...spots].find(([spot]) => Cesium.Cartesian3.equals(spot, position))![1];
          return Cesium.Cartesian2.fromElements(at[0], at[1], result);
        },
      },
    } as unknown as Cesium.Viewer;
    const press = (pointerType: string) => {
      notePointer(canvas, { pointerType });
      return pressedEntity(viewer, new Cesium.Cartesian2(100, 100))?.id;
    };
    return { press, find };
  }

  it('is the pin next to a finger, and only what lies under a mouse', () => {
    const { press } = map({ 'atlas-memories': { 'mem:far': [118, 100], 'mem:near': [110, 108] } });
    expect(press('touch')).toBe('mem:near');
    expect(press('mouse')).toBeUndefined();
    expect(press('pen')).toBeUndefined();
  });

  it('is nothing when no pin is near', () => {
    expect(map({ 'atlas-memories': { 'mem:a': [100, 124] } }).press('touch')).toBeUndefined();
  });

  it('is the nearest of the pins of every layer', () => {
    const layers = { 'atlas-memories': { 'mem:a': [100, 115] }, 'atlas-places': { 'place:b': [100, 110] }, 'atlas-pins': { 'pin:c': [100, 105] }, 'atlas-authoring': { 'authoring:d': [100, 92] } } as Record<string, Record<string, [number, number]>>;
    expect(map(layers).press('touch')).toBe('pin:c');
    layers['atlas-authoring']!['authoring:d'] = [100, 98];
    expect(map(layers).press('touch')).toBe('authoring:d');
  });

  it('is a pin that lies under the finger, even when the middle of another is closer', () => {
    const layers = { 'atlas-memories': { 'mem:under': [100, 112] as [number, number], 'mem:closer': [100, 95] as [number, number] } };
    expect(map(layers, 'mem:under').press('touch')).toBe('mem:under');
  });

  it('is a pin beside a line or an area, and the line where no pin is', () => {
    const pins = { 'atlas-pins': { 'pin:a': [110, 100] as [number, number] } };
    expect(map(pins, 'route-1').press('touch')).toBe('pin:a');
    expect(map({}, 'route-1').press('touch')).toBe('route-1');
  });

  it('leaves the handles of a chosen shape alone', () => {
    const layers = { 'atlas-authoring': { 'authoring:a': [104, 100] as [number, number] } };
    expect(map(layers, 'authoring-vertex:0').press('touch')).toBe('authoring-vertex:0');
  });

  it('is no pin that is hidden, and none that nobody can choose', () => {
    const { press, find } = map({ 'atlas-memories': { 'mem:a': [104, 100], 'atlas-traveler': [101, 100] }, 'atlas-device': { me: [100, 100] } });
    expect(press('touch')).toBe('mem:a');
    find('mem:a')!.show = false;
    expect(press('touch')).toBeUndefined();
  });
});
