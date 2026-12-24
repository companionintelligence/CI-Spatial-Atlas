import { describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { Vector3 } from 'three';
import { aboveHorizon } from '../src/renderers/horizon.js';
import { bindPinVisibility, memoryLabelLayout, pinRoom } from '../src/renderers/pinVisibility.js';
import { buildMemoryLayer } from '../src/renderers/CesiumStoryViewer.js';
import { createWorldTransform, earthToPlayer, geodeticToEarth, playerToEarth } from '../src/renderers/xr/worldTransform.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';

const point = (lon: number, lat = 0, height = 0) => Cesium.Cartesian3.fromDegrees(lon, lat, height);
const instant = (ms: number) => Cesium.JulianDate.fromDate(new Date(ms));
const memory = (id: string, lon: number): AtlasMemory => ({
  id, title: id, timeMs: 0, lat: 0, lon, tod: 'day', whenDate: '', whenTime: '', gradient: '',
});
const view = (height = 900_000) => ({
  mode: Cesium.SceneMode.SCENE3D as Cesium.SceneMode,
  camera: { positionWC: point(0, 0, height), positionCartographic: new Cesium.Cartographic(0, 0, height) },
});

describe('pin horizon', () => {
  it('hides the far side and the near hemisphere beyond the visible limb', () => {
    const eye = point(0, 0, 900_000);
    expect(aboveHorizon(eye, point(0))).toBe(true);
    expect(aboveHorizon(eye, point(28))).toBe(true);
    expect(aboveHorizon(eye, point(29))).toBe(false);
    expect(aboveHorizon(eye, point(180))).toBe(false);
    expect(aboveHorizon(point(179.98, 0, 150), point(-179.98))).toBe(true);
    expect(aboveHorizon(point(0, 0, 1.7), point(0, 0, 30))).toBe(true);
    expect(aboveHorizon(point(0, 90, 10), point(0, -90))).toBe(false);
  });

  it('agrees on a tilted handheld globe and at street level, including the polar flattening', () => {
    const t = createWorldTransform();
    t.quaternion.setFromAxisAngle(new Vector3(1, 2, 3).normalize(), Math.PI / 3);
    for (const scale of [1e-7, 1 / 40]) {
      t.scale = scale;
      const head = earthToPlayer(t, geodeticToEarth(60, -40, 20, new Vector3()), new Vector3());
      const eye = playerToEarth(t, head, new Vector3());
      // A radial normal hides the nearer southern marker and reveals the distant northern one.
      for (const [lat, visible] of [[59.91, true], [60.3, false]] as const) {
        expect(aboveHorizon(eye, geodeticToEarth(lat, -40, 0, new Vector3()))).toBe(visible);
        expect(aboveHorizon(point(-40, 60, 20), point(-40, lat))).toBe(visible);
      }
    }
  });

  it('hides the whole entity, retaining focused labels through rotation and projection changes', () => {
    const scene = view();
    const ds = buildMemoryLayer([memory('here', 0), memory('there', 180)], 'there', false);
    bindPinVisibility(ds, scene, true);
    const here = ds.entities.getById('mem:here')!;
    const there = ds.entities.getById('mem:there')!;
    const tick = () => {
      expect(ds.update(instant(0))).toBe(true);
      return [here.isShowing, there.isShowing];
    };
    expect(tick()).toEqual([true, false]);
    Cesium.Cartesian3.clone(point(180, 0, 900_000), scene.camera.positionWC);
    expect(tick()).toEqual([false, true]);
    expect(there.label?.show?.getValue(instant(0))).toBe(true);
    scene.mode = Cesium.SceneMode.MORPHING;
    expect(tick()).toEqual([false, false]);
    scene.mode = Cesium.SceneMode.SCENE2D;
    expect(tick()).toEqual([true, true]);
    scene.mode = Cesium.SceneMode.COLUMBUS_VIEW;
    expect(tick()).toEqual([true, true]);
    scene.mode = Cesium.SceneMode.SCENE3D;
    expect(tick()).toEqual([false, true]);
    ds.show = false;
    expect(tick()).toEqual([false, false]);
  });

  it('updates the traveler when only the clock changes and respects a close approach', () => {
    const scene = view();
    const ds = buildMemoryLayer([memory('a', 0), { ...memory('b', 160), timeMs: 5000 }], null, true);
    bindPinVisibility(ds, scene, true);
    const traveler = ds.entities.getById('atlas-traveler')!;
    ds.update(instant(0));
    expect(traveler.isShowing).toBe(true);
    ds.update(instant(5000));
    expect(traveler.isShowing).toBe(false);
    ds.update(instant(0));
    expect(traveler.isShowing).toBe(true);
    Object.assign(scene.camera, view(2900).camera);
    ds.update(instant(0));
    expect(traveler.isShowing).toBe(false);
    expect(ds.entities.getById('atlas-route')!.isShowing).toBe(false);
    expect(ds.entities.getById('mem:a')!.isShowing).toBe(true);
  });

  it('handles new and moved drawings and the location marker under a stationary camera', () => {
    const ds = new Cesium.CustomDataSource();
    bindPinVisibility(ds, view());
    ds.update(instant(0));
    const marker = ds.entities.add({ position: point(180), billboard: { image: 'pin.png' } });
    const note = ds.entities.add({ position: point(180), label: { text: 'Note' } });
    const dot = ds.entities.add({ point: { pixelSize: 12 } });
    ds.update(instant(0));
    expect([marker, note, dot].map(p => p.isShowing)).toEqual([false, false, false]);
    for (const pin of [marker, note, dot]) pin.position = new Cesium.ConstantPositionProperty(point(0));
    ds.update(instant(0));
    expect([marker, note, dot].map(p => p.isShowing)).toEqual([true, true, true]);
  });
});

describe('pins with no room between them', () => {
  /** A view of a small area: one degree is so many pixels, and nothing is behind the globe. */
  function flat(pixels: number) {
    const scene = {
      ...view(),
      mode: Cesium.SceneMode.SCENE2D as Cesium.SceneMode,
      canvas: { clientWidth: 400, clientHeight: 300 },
      cartesianToCanvasCoordinates(position: Cesium.Cartesian3, result: Cesium.Cartesian2) {
        const { longitude, latitude } = Cesium.Cartographic.fromCartesian(position);
        return Cesium.Cartesian2.fromElements(
          200 + Cesium.Math.toDegrees(longitude) * scene.pixels, 150 - Cesium.Math.toDegrees(latitude) * scene.pixels, result);
      },
      pixels,
      zoom(to: number) { scene.pixels = to; matrix[0] = to; },
    };
    const matrix = new Cesium.Matrix4();
    Object.assign(scene.camera, { viewMatrix: matrix, frustum: { projectionMatrix: Cesium.Matrix4.IDENTITY } });
    return scene;
  }
  const shown = (ds: Cesium.CustomDataSource) => {
    ds.update(instant(0));
    return ds.entities.values.filter(p => p.point && p.isShowing).map(p => p.id.replace('mem:', '')).join(' ');
  };

  it('show the first of them, and the others as one comes closer', () => {
    const scene = flat(100);
    const ds = buildMemoryLayer([memory('a', 0), memory('b', 0.05), memory('c', 0.11), memory('d', 1)], null, false);
    bindPinVisibility(ds, scene, true, undefined, pinRoom(scene as unknown as Cesium.Scene));
    expect(shown(ds)).toBe('a c d'); // b is 5 pixels from a. c is 11 from a, and b is not there to push it away.
    scene.zoom(170);
    expect(shown(ds)).toBe('a c d');
    scene.zoom(210);
    expect(shown(ds)).toBe('a b c d');
    scene.zoom(10);
    expect(shown(ds)).toBe('a d');
  });

  it('always show the chosen one', () => {
    const scene = flat(100);
    let chosen: string | null = 'b';
    const ds = buildMemoryLayer([memory('a', 0), memory('b', 0.05), memory('c', 0.11)], chosen, false);
    bindPinVisibility(ds, scene, true, undefined, pinRoom(scene as unknown as Cesium.Scene, () => chosen && `mem:${chosen}`));
    expect(shown(ds)).toBe('b');
    chosen = 'c';
    expect(shown(ds)).toBe('a c');
    chosen = 'not on the map';
    expect(shown(ds)).toBe('a c');
    chosen = null;
    expect(shown(ds)).toBe('a c');
  });

  it('keep their places while nothing moves, and also when all of them are looked at again', () => {
    const scene = flat(100);
    const pins = [memory('a', 0), memory('b', 0.05), memory('c', 0.3)];
    const [fixed, edited] = [true, false].map((layer) => {
      const ds = buildMemoryLayer(pins, null, false);
      bindPinVisibility(ds, scene, layer, undefined, pinRoom(scene as unknown as Cesium.Scene));
      return ds;
    });
    for (let i = 0; i < 3; i++) expect([shown(fixed!), shown(edited!)]).toEqual(['a c', 'a c']);
    scene.mode = Cesium.SceneMode.COLUMBUS_VIEW;
    expect([shown(fixed!), shown(edited!)]).toEqual(['a c', 'a c']);
  });

  it('are judged by their distance alone, wherever on the screen they are', () => {
    const near = [0, 3.2, 6.9, 7.2, 9.9], far = [10.1, 14, 20];
    for (let left = -199; left < 180; left += 13.7) {
      for (const [gap, both] of [...near.map(g => [g, false] as const), ...far.map(g => [g, true] as const)]) {
        const scene = flat(2);
        const ds = buildMemoryLayer([memory('a', left / 2), memory('b', (left + gap) / 2)], null, false);
        bindPinVisibility(ds, scene, true, undefined, pinRoom(scene as unknown as Cesium.Scene));
        expect(shown(ds), `${gap} pixels apart at ${left}`).toBe(both ? 'a b' : 'a');
      }
    }
  });

  it('do not matter outside the screen, and fit a window of another size', () => {
    const scene = flat(100);
    const ds = buildMemoryLayer([memory('a', 5), memory('b', 5.01), memory('c', 0)], null, false);
    bindPinVisibility(ds, scene, true, undefined, pinRoom(scene as unknown as Cesium.Scene));
    expect(shown(ds)).toBe('a b c');
    scene.canvas.clientWidth = 1400;
    expect(shown(ds)).toBe('a c');
  });
});

it('moves only the selected label around nearby pins, reusing layout until the view changes', () => {
  const scene = {
    ...view(14_000),
    canvas: { clientWidth: 390, clientHeight: 844 },
    cartesianToCanvasCoordinates: vi.fn((position: Cesium.Cartesian3, result: Cesium.Cartesian2) =>
      Cesium.Cartesian2.fromElements(position.y ? 164 : 195, position.y ? 392 : 422, result)),
  };
  const matrix = new Cesium.Matrix4();
  Object.assign(scene.camera, { viewMatrix: matrix, frustum: { projectionMatrix: Cesium.Matrix4.IDENTITY } });
  const ds = buildMemoryLayer([memory('bridge', 0), memory('park', .001)], 'bridge', false);
  const bridge = ds.entities.getById('mem:bridge')!;
  const park = ds.entities.getById('mem:park')!;
  const time = instant(0);
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ({ measureText: () => ({ width: 145 }) }) }) });
  try {
    const layout = memoryLabelLayout(ds, scene as unknown as Cesium.Scene, () => 'bridge');
    bindPinVisibility(ds, scene, true, layout);
    ds.update(time);
    expect(bridge.label?.pixelOffset?.getValue(time).y).toBe(42);
    expect(park.isShowing).toBe(true);
    ds.update(time);
    expect(scene.cartesianToCanvasCoordinates).toHaveBeenCalledTimes(2);
    matrix[0] = 1;
    scene.cartesianToCanvasCoordinates.mockImplementation((position, result) =>
      Cesium.Cartesian2.fromElements(position.y ? 360 : 195, position.y ? 392 : 422, result));
    ds.update(time);
    expect(bridge.label?.pixelOffset?.getValue(time).y).toBe(-18);
  } finally { vi.unstubAllGlobals(); }
});
