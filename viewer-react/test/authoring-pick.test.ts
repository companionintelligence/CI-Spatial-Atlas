import * as Cesium from 'cesium';
import { describe, expect, it, vi } from 'vitest';
import { drawnAt, notePointer, pickEntityPosition, pickGlobePoint, pressedEntity } from '../src/authoring/pick.js';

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
  /** Pins at places on the screen, what Cesium finds exactly under the press, and what it finds near it. */
  function map(layers: Record<string, Record<string, [x: number, y: number]>>, under?: string, near = under) {
    const spots = new Map<Cesium.Cartesian3, [number, number]>();
    const sources = Object.entries(layers).map(([name, pins]) => {
      const source = new Cesium.CustomDataSource(name);
      for (const [id, at] of Object.entries(pins)) {
        const position = Cesium.Cartesian3.fromDegrees(spots.size + 1, 0);
        spots.set(position, at);
        source.entities.add({ id, position, point: { pixelSize: 11 } });
      }
      return source;
    });
    const canvas = {} as HTMLCanvasElement;
    const find = (id: string) => sources.map((source) => source.entities.getById(id)).find(Boolean);
    Object.assign(canvas, { clientWidth: 390 });
    const viewer = {
      isDestroyed: () => false,
      clock: { currentTime: new Cesium.JulianDate() },
      dataSources: { length: sources.length, get: (i: number) => sources[i] },
      scene: {
        canvas,
        drawingBufferWidth: 1170,
        pick: (_: Cesium.Cartesian2, width = 3) => {
          // Three pixels of the picture are one of ours, and a finger reaches 22 of those to each side.
          const id = width > 3 ? near : under;
          expect([3, 133]).toContain(width);
          return id ? { id: find(id) ?? new Cesium.Entity({ id, polyline: {} }) } : undefined;
        },
        cartesianToCanvasCoordinates: (position: Cesium.Cartesian3, result: Cesium.Cartesian2) => {
          const at = [...spots].find(([spot]) => Cesium.Cartesian3.equals(spot, position))![1];
          return Cesium.Cartesian2.fromElements(at[0], at[1], result);
        },
      },
    } as unknown as Cesium.Viewer;
    const at = new Cesium.Cartesian2(100, 100);
    const press = (pointerType: string) => {
      notePointer(canvas, { pointerType });
      return pressedEntity(viewer, at)?.id;
    };
    /** Which of the pins a measurement takes the place of. */
    const measure = (pointerType: string) => {
      notePointer(canvas, { pointerType });
      const place = pickEntityPosition(viewer, at);
      return place && sources.flatMap((source) => source.entities.values)
        .find((pin) => Cesium.Cartesian3.equalsEpsilon(pin.position!.getValue(viewer.clock.currentTime), Cesium.Cartesian3.fromDegrees(place.lon, place.lat, place.height), 0, 1e-3))?.id;
    };
    return { press, measure, find };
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

  it('is a handle next to a finger, unless a pin is closer', () => {
    const layers = { 'atlas-authoring': { 'authoring-vertex:0': [115, 100], 'authoring-move': [100, 118] } } as Record<string, Record<string, [number, number]>>;
    // The area itself lies under the finger as well.
    expect(map(layers, 'authoring:area').press('touch')).toBe('authoring-vertex:0');
    expect(map(layers, 'authoring:area').press('mouse')).toBe('authoring:area');
    layers['atlas-memories'] = { 'mem:a': [92, 100] };
    expect(map(layers).press('touch')).toBe('mem:a');
  });

  it('is a line or an area next to a finger when no pin is', () => {
    expect(map({}, undefined, 'track-1').press('touch')).toBe('track-1');
    expect(map({}, undefined, 'track-1').press('mouse')).toBeUndefined();
    expect(map({ 'atlas-pins': { 'pin:a': [100, 121] } }, undefined, 'track-1').press('touch')).toBe('pin:a');
    expect(map({}, 'area', 'track-1').press('touch')).toBe('area');
  });

  it('is a pin to measure from, next to a finger as well', () => {
    const layers = { 'atlas-pins': { 'pin:a': [112, 100] }, 'atlas-authoring': { 'authoring-draft-vertex:0': [101, 100] } } as Record<string, Record<string, [number, number]>>;
    expect(map(layers).measure('touch')).toBe('pin:a');
    expect(map(layers).measure('mouse')).toBeNull();
    // The line of the last measurement runs up to the pin.
    expect(map(layers, 'authoring-measure-line').measure('touch')).toBe('pin:a');
    expect(map(layers, undefined, 'track-1').measure('touch')).toBe('pin:a');
    expect(map({}, undefined, 'track-1').measure('touch')).toBeNull();
  });

  it('is no pin that is hidden, and none that nobody can choose', () => {
    const { press, find } = map({ 'atlas-memories': { 'mem:a': [104, 100], 'atlas-traveler': [101, 100] }, 'atlas-device': { me: [100, 100] } });
    expect(press('touch')).toBe('mem:a');
    find('mem:a')!.show = false;
    expect(press('touch')).toBeUndefined();
  });
});

describe('a Timeline visit on the spot of a photo', () => {
  /** What Cesium finds under a press, top first. A visit's ring is drawn over the pin it shares a spot with. */
  function under(...ids: string[]) {
    const stack = ids.map((id) => new Cesium.Entity({ id, position: Cesium.Cartesian3.fromDegrees(-9.14, 38.71), point: { pixelSize: 7 } }));
    const canvas = {} as HTMLCanvasElement;
    notePointer(canvas, { pointerType: 'mouse' });
    const drills: number[] = [];
    const viewer = {
      isDestroyed: () => false, clock: { currentTime: new Cesium.JulianDate() }, dataSources: { length: 0, get: () => undefined },
      scene: {
        canvas,
        pick: () => (stack[0] ? { id: stack[0] } : undefined),
        drillPick: (_: Cesium.Cartesian2, limit: number) => {
          drills.push(limit);
          return stack.slice(0, limit).map((id) => ({ id }));
        },
      },
    } as unknown as Cesium.Viewer;
    const at = new Cesium.Cartesian2(100, 100);
    return { pressed: () => pressedEntity(viewer, at)?.id ?? null, hovered: () => drawnAt(viewer, at)?.id ?? null, drills };
  }

  it('opens the photo under it, and points at it', () => {
    const spot = under('visit:v1', 'mem:photo-1');
    expect(spot.pressed()).toBe('mem:photo-1');
    expect(spot.hovered()).toBe('mem:photo-1');
  });

  it('is nothing where there are only visits', () => {
    expect(under('visit:v1', 'visit:v2').pressed()).toBeNull();
    expect(under('visit:v1').hovered()).toBeNull();
  });

  it('looks no further when the photo is on top', () => {
    const spot = under('mem:photo-1', 'visit:v1');
    expect(spot.pressed()).toBe('mem:photo-1');
    expect(spot.drills).toEqual([]);
  });
});

describe('a pin with an elevation', () => {
  /** A mountain hut from a file, seen from the side: one pixel is 20 meters up. */
  function hut(heightReference: Cesium.HeightReference, globe: unknown) {
    const source = new Cesium.CustomDataSource('atlas-pins');
    source.entities.add({ id: 'pin:hut', position: Cesium.Cartesian3.fromDegrees(7, 46, 3000), point: { heightReference } });
    const canvas = {} as HTMLCanvasElement;
    notePointer(canvas, { pointerType: 'touch' });
    const viewer = {
      isDestroyed: () => false, clock: { currentTime: new Cesium.JulianDate() }, dataSources: { length: 1, get: () => source },
      scene: {
        canvas, globe, pick: () => undefined,
        cartesianToCanvasCoordinates: (position: Cesium.Cartesian3, result: Cesium.Cartesian2) =>
          Cesium.Cartesian2.fromElements(100, 300 - Cesium.Cartographic.fromCartesian(position).height / 20, result),
      },
    } as unknown as Cesium.Viewer;
    return {
      opensAt: (y: number) => !!pressedEntity(viewer, new Cesium.Cartesian2(109, y)),
      height: (y: number) => pickEntityPosition(viewer, new Cesium.Cartesian2(109, y))?.height,
    };
  }
  const { CLAMP_TO_GROUND, NONE } = Cesium.HeightReference;
  const flat = { show: true, terrainProvider: new Cesium.EllipsoidTerrainProvider() };

  it('is pressed and measured where it is drawn: on the ground of a map without mountains', () => {
    const pin = hut(CLAMP_TO_GROUND, flat);
    expect([pin.opensAt(300), pin.opensAt(150)]).toEqual([true, false]);
    expect(pin.height(300)).toBeCloseTo(0, 3);
  });

  it('is up there with mountains, with the tiles that replace the globe, and when it is a plane', () => {
    for (const pin of [
      hut(CLAMP_TO_GROUND, { show: true, terrainProvider: {} }), hut(CLAMP_TO_GROUND, { ...flat, show: false }), hut(NONE, flat),
    ]) {
      expect([pin.opensAt(300), pin.opensAt(150)]).toEqual([false, true]);
      expect(pin.height(150)).toBeCloseTo(3000, 3);
    }
  });
});
