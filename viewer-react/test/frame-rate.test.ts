/**
 * The map is redrawn all the time, which costs battery and heat. It has to slow down when
 * nothing moves, and nobody may notice: any movement brings back full speed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { restWhenStill } from '../src/renderers/frameRate.js';

function setup() {
  const page = new EventTarget();
  const camera = { viewMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY) };
  const clock = { currentTime: Cesium.JulianDate.fromIso8601('2026-01-01T00:00:00Z') };
  const mesh = Object.assign(Object.create(Cesium.Cesium3DTileset.prototype) as object, { show: true });
  let meshLoaded = true;
  Object.defineProperty(mesh, 'tilesLoaded', { get: () => meshLoaded });
  const scene = {
    canvas: { ownerDocument: page },
    globe: { show: true, tilesLoaded: true },
    mode: Cesium.SceneMode.SCENE3D as Cesium.SceneMode,
    primitives: { length: 1, get: () => mesh },
    postRender: new Cesium.Event(),
  };
  const viewer = { scene, camera, clock, targetFrameRate: undefined as number | undefined, isDestroyed: () => false };
  const stop = restWhenStill(viewer as unknown as Cesium.Viewer);
  /** Let `ms` pass, then draw. */
  const drawAfter = (ms: number) => { vi.advanceTimersByTime(ms); scene.postRender.raiseEvent(); };
  drawAfter(16);
  return { page, camera, clock, scene, viewer, stop, drawAfter, setMeshLoaded: (loaded: boolean) => { meshLoaded = loaded; } };
}

describe('drawing less while the map stands still', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['performance'] }); });
  afterEach(() => { vi.useRealTimers(); });

  it('rests after three seconds without movement', () => {
    const { viewer, drawAfter } = setup();
    drawAfter(2_900);
    expect(viewer.targetFrameRate).toBeUndefined();
    drawAfter(200);
    expect(viewer.targetFrameRate).toBe(30);
  });

  it.each<[string, (map: ReturnType<typeof setup>) => void]>([
    ['the camera moves', ({ camera }) => { camera.viewMatrix[12] = 5; }],
    ['a story plays', ({ clock }) => { Cesium.JulianDate.addSeconds(clock.currentTime, 1, clock.currentTime); }],
    ['the map changes shape', ({ scene }) => { scene.mode = Cesium.SceneMode.MORPHING; }],
    ['map pictures load', ({ scene }) => { scene.globe.tilesLoaded = false; }],
    ['buildings load', ({ setMeshLoaded }) => { setMeshLoaded(false); }],
  ])('is back at full speed as soon as %s', (_, change) => {
    const map = setup();
    map.drawAfter(4_000);
    expect(map.viewer.targetFrameRate).toBe(30);
    change(map);
    map.drawAfter(33);
    expect(map.viewer.targetFrameRate).toBeUndefined();
  });

  it.each(['pointerdown', 'wheel', 'keydown'])('does not wait for a drawn frame on %s', (gesture) => {
    const { page, viewer, drawAfter } = setup();
    drawAfter(4_000);
    page.dispatchEvent(new Event(gesture));
    expect(viewer.targetFrameRate).toBeUndefined();
    drawAfter(2_900);
    expect(viewer.targetFrameRate).toBeUndefined();
  });

  it('leaves the map at full speed when it stops watching', () => {
    const { page, viewer, scene, stop, drawAfter } = setup();
    drawAfter(4_000);
    stop();
    expect(viewer.targetFrameRate).toBeUndefined();
    expect(scene.postRender.numberOfListeners).toBe(0);
    viewer.targetFrameRate = 30;
    page.dispatchEvent(new Event('pointerdown'));
    expect(viewer.targetFrameRate).toBe(30);
  });
});
