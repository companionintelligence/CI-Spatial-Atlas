/**
 * The map is redrawn all the time, which costs battery and heat. It has to slow down when
 * nothing moves, and nobody may notice: any movement brings back full speed. A map that is
 * too much for its device has to give up detail, and only where that helps.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { AMBIENT_FPS, governFrames, IDLE_FPS } from '../src/renderers/frameGovernor.js';
import type { SkyQuality } from '../src/renderers/sky/model.js';

let page: EventTarget;

function setup({ ambient = false, start: first = 'high' as SkyQuality } = {}) {
  const camera = { viewMatrix: Cesium.Matrix4.clone(Cesium.Matrix4.IDENTITY) };
  const clock = { currentTime: Cesium.JulianDate.fromIso8601('2026-01-01T00:00:00Z') };
  const mesh = Object.assign(Object.create(Cesium.Cesium3DTileset.prototype) as object, { show: true });
  let meshLoaded = true;
  Object.defineProperty(mesh, 'tilesLoaded', { get: () => meshLoaded });
  const scene = {
    globe: { show: true, tilesLoaded: true },
    mode: Cesium.SceneMode.SCENE3D as Cesium.SceneMode,
    primitives: { length: 1, get: () => mesh },
    postRender: new Cesium.Event(),
  };
  const viewer = {
    scene, camera, clock, resolutionScale: 0.5,
    targetFrameRate: undefined as number | undefined, isDestroyed: () => false,
  };
  const onQuality = vi.fn();
  const stop = governFrames(viewer as unknown as Cesium.Viewer, { start: first, ambient: () => ambient, onQuality });
  /** Let `ms` pass, then draw. */
  const drawAfter = (ms: number) => { vi.advanceTimersByTime(ms); scene.postRender.raiseEvent(); };
  /** Fly for a while, with that long between two frames. */
  const fly = (ms: number, frames = 45) => {
    for (let i = 0; i < frames; i++) { camera.viewMatrix[12]! += 1; drawAfter(ms); }
  };
  drawAfter(16);
  return { camera, clock, scene, viewer, stop, drawAfter, fly, onQuality, setMeshLoaded: (loaded: boolean) => { meshLoaded = loaded; } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  page = new EventTarget();
  vi.stubGlobal('window', page);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('drawing less while the map stands still', () => {
  it('rests once nothing has moved for a moment', () => {
    const { viewer, drawAfter } = setup();
    drawAfter(1_500);
    expect(viewer.targetFrameRate).toBeUndefined();
    drawAfter(200);
    expect(viewer.targetFrameRate).toBe(IDLE_FPS);
  });

  it('keeps drifting clouds smooth', () => {
    const { viewer, drawAfter } = setup({ ambient: true });
    drawAfter(4_000);
    expect(viewer.targetFrameRate).toBe(AMBIENT_FPS);
  });

  it.each<[string, (map: ReturnType<typeof setup>) => void]>([
    ['the camera moves', ({ camera }) => { camera.viewMatrix[12] = 5; }],
    ['a story plays', ({ clock }) => { Cesium.JulianDate.addSeconds(clock.currentTime, 1, clock.currentTime); }],
    ['the map changes shape', ({ scene }) => { scene.mode = Cesium.SceneMode.MORPHING; }],
    ['map pictures load', ({ scene }) => { scene.globe.tilesLoaded = false; }],
    ['a 3D layer on the globe loads', ({ setMeshLoaded }) => { setMeshLoaded(false); }],
    ['cities load in place of the globe', ({ scene, setMeshLoaded }) => { scene.globe.show = false; setMeshLoaded(false); }],
  ])('is back at full speed as soon as %s', (_, change) => {
    const map = setup();
    map.drawAfter(4_000);
    expect(map.viewer.targetFrameRate).toBe(IDLE_FPS);
    change(map);
    map.drawAfter(125);
    expect(map.viewer.targetFrameRate).toBeUndefined();
  });

  it.each(['pointerdown', 'pointermove', 'wheel', 'keydown', 'touchstart'])('does not wait for a drawn frame on %s', (gesture) => {
    const { viewer, drawAfter } = setup();
    drawAfter(4_000);
    page.dispatchEvent(new Event(gesture));
    expect(viewer.targetFrameRate).toBeUndefined();
    drawAfter(1_500);
    expect(viewer.targetFrameRate).toBeUndefined();
  });

  it('leaves the map at full speed when it stops watching', () => {
    const { viewer, scene, stop, drawAfter } = setup();
    drawAfter(4_000);
    stop();
    expect(viewer.targetFrameRate).toBeUndefined();
    expect(scene.postRender.numberOfListeners).toBe(0);
    viewer.targetFrameRate = 30;
    page.dispatchEvent(new Event('pointerdown'));
    expect(viewer.targetFrameRate).toBe(30);
  });
});

describe('a map that is too much for its device', () => {
  it('gives up clouds first, then sharpness, and gets it back at the end', () => {
    const { viewer, fly, onQuality, stop } = setup();
    fly(60);
    expect(onQuality).toHaveBeenLastCalledWith('medium');
    expect(viewer.resolutionScale).toBe(0.5);
    fly(45);
    expect(onQuality).toHaveBeenLastCalledWith('low');
    expect(viewer.resolutionScale).toBeCloseTo(0.5 * 0.85);
    stop();
    expect(viewer.resolutionScale).toBe(0.5);
  });

  it('takes a step back that did not help, as on a screen held at 30 pictures a second', () => {
    const { viewer, fly, onQuality } = setup();
    fly(33);
    expect(onQuality).toHaveBeenLastCalledWith('medium');
    fly(33);
    expect(onQuality).toHaveBeenLastCalledWith('high');
    fly(33, 200);
    expect(onQuality).toHaveBeenCalledTimes(2);
    expect(viewer.resolutionScale).toBe(0.5);
  });

  it('keeps every pixel on a phone that begins with the plainest sky and is held at 30 pictures a second', () => {
    const { viewer, fly, stop } = setup({ start: 'low' });
    fly(33);
    expect(viewer.resolutionScale).toBeLessThan(0.5);
    fly(33, 200);
    expect(viewer.resolutionScale).toBe(0.5);
    stop();
    expect(viewer.resolutionScale).toBe(0.5);
  });

  it('gives back what a slow start took', () => {
    const { viewer, fly, onQuality } = setup();
    fly(60);
    fly(45);
    fly(35);
    expect(viewer.resolutionScale).toBeCloseTo(0.5 * 0.7);
    fly(8, 45 * 4);
    expect(viewer.resolutionScale).toBe(0.5);
    expect(onQuality).toHaveBeenLastCalledWith('high');
  });

  it('does not go up and down for ever', () => {
    const { viewer, fly, onQuality } = setup();
    fly(60);
    fly(12);
    expect(onQuality).toHaveBeenLastCalledWith('high');
    fly(60);
    expect(onQuality).toHaveBeenLastCalledWith('medium');
    fly(12, 45 * 6);
    expect(onQuality).toHaveBeenCalledTimes(3);
    expect(viewer.resolutionScale).toBe(0.5);
  });

  it('leaves a fast one alone', () => {
    const { fly, onQuality } = setup();
    fly(8, 200);
    expect(onQuality).not.toHaveBeenCalled();
  });
});
