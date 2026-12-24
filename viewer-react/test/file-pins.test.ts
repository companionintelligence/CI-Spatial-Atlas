import * as Cesium from 'cesium';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Item } from '@companion-atlas/story';
import { buildPinLayer, choosePin, pinNames } from '../src/renderers/filePins.js';
import { bindPinVisibility, pinRoom } from '../src/renderers/pinVisibility.js';
import type { FilePlace } from '../src/story/filePlaces.js';

const now = Cesium.JulianDate.fromDate(new Date(0));
const place = (id: string, more: Partial<Item> = {}, lon = 0): FilePlace => ({
  id, name: `Place ${id}`, latitude: 0, longitude: lon, visitStats: { visitCount: 0 },
  item: { id, type: 'marker', position: { lat: 0, lon }, ...more } as Item,
});
const pin = (ds: Cesium.CustomDataSource, id: string) => ds.entities.getById(`pin:${id}`)!;
const value = (property: Cesium.Property | undefined) => property?.getValue(now);
afterEach(() => vi.unstubAllGlobals());

describe('the pins of a file', () => {
  it('are its markers and notes: lines, areas and tracks come with the story', () => {
    const ds = buildPinLayer([place('a'), place('b', { type: 'note', text: 'Hello' }), place('c', { type: 'line', positions: [] } as Partial<Item>)], null);
    expect(ds.entities.values.map((e) => e.id)).toEqual(['pin:a', 'pin:b']);
    expect(ds.name).toBe('atlas-pins');
  });

  it('stand on the ground, whatever elevation the file has for them, and an aircraft stays up', () => {
    const height = (metres?: number) => value(pin(buildPinLayer([place('a', { position: { lat: 0, lon: 0, height: metres } } as Partial<Item>)], null), 'a').point!.heightReference);
    expect(height(1640)).toBe(Cesium.HeightReference.CLAMP_TO_GROUND);
    expect(height(11_000)).toBe(Cesium.HeightReference.NONE);
    expect(height()).toBe(Cesium.HeightReference.NONE);
  });

  it('have an icon of the gallery, and never a picture from an address that the file names', () => {
    const ds = buildPinLayer([place('a', { icon: 'maki:marker' } as Partial<Item>), place('b', { icon: 'https://tracker.test/x.png' } as Partial<Item>)], null);
    expect(value(pin(ds, 'a').billboard!.image)).toMatch(/^data:image\/svg/);
    expect(pin(ds, 'b').billboard).toBeUndefined();
    expect(pin(ds, 'b').point).toBeDefined();
  });

  it('stand out when chosen, and stay hidden behind the globe', () => {
    const places = [place('a'), place('b')];
    const ds = buildPinLayer(places, null);
    const size = (id: string) => value(pin(ds, id).point!.pixelSize);
    pin(ds, 'b').show = false;
    const rest = pin(ds, 'a');
    choosePin(ds, places, null, 'b');
    expect([size('a'), size('b')]).toEqual([11, 15]);
    expect(pin(ds, 'b').show).toBe(false);
    expect(pin(ds, 'a')).toBe(rest);
    choosePin(ds, places, 'b', 'a');
    expect([size('a'), size('b')]).toEqual([15, 11]);
    choosePin(ds, places, 'a', null);
    expect([size('a'), size('b')]).toEqual([11, 11]);
  });

  it('are named one by one in a big file', () => {
    const places = Array.from({ length: 61 }, (_, i) => place(String(i)));
    const ds = buildPinLayer(places, '7');
    expect(ds.entities.values.filter((e) => e.label).map((e) => e.id)).toEqual(['pin:7']);
    choosePin(ds, places, '7', '8');
    expect(ds.entities.values.filter((e) => e.label).map((e) => e.id)).toEqual(['pin:8']);
  });
});

describe('the names beside the pins', () => {
  /** Puts every pin where the test wants it on a screen of 400 x 300, and higher up with an elevation. A name is 60 pixels wide. */
  function screen(spots: Record<string, [x: number, y: number]>, chosen: string | null = null, elevations: Record<string, number> = {}) {
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 44 }) }) }) });
    const ids = Object.keys(spots);
    const places = ids.map((id, i) => place(id, { position: { lat: 0, lon: i / 1000, height: elevations[id] } } as Partial<Item>, i / 1000));
    const state = { chosen };
    const camera = {
      positionWC: Cesium.Cartesian3.fromDegrees(0, 0, 20_000), positionCartographic: new Cesium.Cartographic(0, 0, 20_000),
      viewMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY), frustum: { projectionMatrix: Cesium.Matrix4.IDENTITY },
    };
    const scene = {
      mode: Cesium.SceneMode.SCENE3D as Cesium.SceneMode, camera, canvas: { clientWidth: 400, clientHeight: 300 },
      globe: { show: true, terrainProvider: new Cesium.EllipsoidTerrainProvider() as Cesium.TerrainProvider },
      cartesianToCanvasCoordinates: vi.fn((position: Cesium.Cartesian3, result: Cesium.Cartesian2): Cesium.Cartesian2 | undefined => {
        const { longitude, height } = Cesium.Cartographic.fromCartesian(position);
        const [x, y] = spots[ids[Math.round(Cesium.Math.toDegrees(longitude) * 1000)]!]!;
        return Cesium.Cartesian2.fromElements(x, y - height / 50, result);
      }),
    };
    const ds = buildPinLayer(places, chosen);
    bindPinVisibility(ds, scene as unknown as Cesium.Scene, true, pinNames(ds, scene as unknown as Cesium.Scene, () => state.chosen),
      pinRoom(scene as unknown as Cesium.Scene, () => state.chosen && `pin:${state.chosen}`));
    const names = () => {
      ds.update(now);
      return Object.fromEntries(ids.flatMap((id) => {
        const { label } = pin(ds, id);
        return value(label?.show) ? [[id, value(label!.pixelOffset) as Cesium.Cartesian2]] : [];
      }).map(([id, { x, y }]) => [id, [x, y]]));
    };
    const move = () => { camera.viewMatrix = Cesium.Matrix4.fromTranslation(new Cesium.Cartesian3(Math.random(), 0, 0)); };
    return { ds, places, scene, names, move, choose: (id: string | null) => { choosePin(ds, places, state.chosen, id); state.chosen = id; } };
  }

  it('are all there when there is room, inside the screen', () => {
    expect(screen({ a: [100, 100], b: [250, 200], edge: [5, 60], top: [300, 12] }).names()).toEqual({
      a: [0, -16], b: [0, -16], edge: [29, -16], top: [0, 42],
    });
  });

  it('cover no pin and no other name', () => {
    const { names } = screen({ a: [100, 100], above: [110, 70], beside: [175, 104] });
    const shown = names();
    // Another pin is where the name of "a" would go first, so it goes below.
    expect(shown.a).toEqual([0, 42]);
    expect(shown.beside).toEqual([0, -16]);
  });

  it('belong to one of two pins that would look like one: the first, or the chosen one', () => {
    const { ds, names, choose } = screen({ a: [200, 150], b: [205, 153] });
    const shown = () => [Object.keys(names()), ['a', 'b'].filter((id) => pin(ds, id).isShowing)];
    expect(shown()).toEqual([['a'], ['a']]);
    choose('b');
    expect(shown()).toEqual([['b'], ['b']]);
    choose(null);
    expect(shown()).toEqual([['a'], ['a']]);
  });

  it('and the pins have room where they are drawn: huts are on the ground of a map without mountains', () => {
    const { ds, names, scene } = screen({ a: [200, 150], b: [205, 153] }, null, { a: 2_500, b: 4_800 });
    const shown = () => [Object.keys(names()), ['a', 'b'].filter((id) => pin(ds, id).isShowing)];
    expect(shown()).toEqual([['a'], ['a']]);
    scene.globe.terrainProvider = {} as Cesium.TerrainProvider;
    expect(shown()).toEqual([['a', 'b'], ['a', 'b']]);
  });

  it('are back after the flat map, also when nothing moves any more', () => {
    const { ds, names, scene } = screen({ a: [200, 150], b: [205, 153], c: [100, 100] });
    const shown = () => [Object.keys(names()), ['a', 'b', 'c'].filter((id) => pin(ds, id).isShowing)];
    const before = shown();
    scene.mode = Cesium.SceneMode.COLUMBUS_VIEW;
    // Cesium knows no place on the screen until it has drawn the new map.
    const where = scene.cartesianToCanvasCoordinates.getMockImplementation()!;
    scene.cartesianToCanvasCoordinates.mockImplementation(() => undefined);
    expect(Object.keys(names())).toEqual([]);
    scene.cartesianToCanvasCoordinates.mockImplementation(where);
    expect(shown()).toEqual(before);
    expect(before).toEqual([['a', 'c'], ['a', 'c']]);
  });

  it('give way to the name of the chosen pin', () => {
    const { names, choose } = screen({ a: [200, 150], b: [230, 150], c: [215, 180], d: [215, 120] });
    expect(names().b).toBeUndefined();
    choose('b');
    expect(names().b).toBeDefined();
  });

  it('are gone with a pin that leaves the screen or the near side of the globe', () => {
    const spots: Record<string, [number, number]> = { a: [100, 100], b: [250, 200] };
    const { ds, names, move } = screen(spots);
    expect(Object.keys(names())).toEqual(['a', 'b']);
    spots.a = [-20, 100];
    move();
    expect(Object.keys(names())).toEqual(['b']);
    pin(ds, 'b').show = false;
    expect(pin(ds, 'b').isShowing).toBe(false);
  });

  it('are worked out again only when the view changes', () => {
    const { names, scene, move } = screen({ a: [100, 100], b: [250, 200] });
    names();
    const calls = scene.cartesianToCanvasCoordinates.mock.calls.length;
    names();
    expect(scene.cartesianToCanvasCoordinates).toHaveBeenCalledTimes(calls);
    move();
    names();
    expect(scene.cartesianToCanvasCoordinates.mock.calls.length).toBeGreaterThan(calls);
  });
});
