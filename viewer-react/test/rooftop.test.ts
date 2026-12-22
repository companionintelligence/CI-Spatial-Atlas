import * as Cesium from 'cesium';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  centerSurface, clearDistance, closeUpPose, markBuildingFailure, detailAt, flyToRooftop, mountAltitudeDetail,
  registerPhotorealisticSurface, registerBuildingSurface, type RooftopStatus,
} from '../src/renderers/rooftop.js';
import { ATLAS_LAYER_TAG } from '../src/layers/cesium.js';

const point = { lat: 64.14, lon: -21.94 };
const location = Cesium.Cartographic.fromDegrees(point.lon, point.lat);

function setup() {
  const canvas = Object.assign(new EventTarget(), { clientWidth: 1280, clientHeight: 720 });
  const scene = {
    canvas,
    mode: Cesium.SceneMode.SCENE3D,
    globe: { show: true, getHeight: vi.fn(() => 0), maximumScreenSpaceError: 2 },
    preRender: new Cesium.Event(), postRender: new Cesium.Event(), morphStart: new Cesium.Event(),
    requestRender: vi.fn(() => queueMicrotask(() => scene.postRender.raiseEvent())),
    pickPosition: vi.fn(() => Cesium.Cartographic.toCartesian(location)),
    pickPositionSupported: true,
  };
  const camera = {
    heading: Math.PI / 4, cancelFlight: vi.fn(), frustum: { fov: Math.PI / 3 },
    flyTo: vi.fn((flight: Parameters<Cesium.Camera['flyTo']>[0]) => flight.complete?.()),
    positionWC: Cesium.Cartesian3.fromDegrees(point.lon, point.lat, 18_000),
    positionCartographic: Cesium.Cartographic.fromDegrees(point.lon, point.lat, 18_000),
  };
  const maps: { show: boolean; imageryProvider: { maximumLevel?: number } }[] = [{ show: true, imageryProvider: {} }];
  const viewer = {
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
    isDestroyed: () => false,
    imageryLayers: { get length() { return maps.length; }, get: (i: number) => maps[i] },
    camera, scene,
  } as unknown as Cesium.Viewer;
  const changes: RooftopStatus[] = [];
  const opts = {
    buildings: false, reduceMotion: true,
    onStatus: (status: RooftopStatus) => { changes.push(status); },
  };
  const attach = (height?: number) => {
    opts.buildings = true;
    scene.globe.show = false;
    const mesh = {
      show: true, tilesLoaded: true, isDestroyed: () => false,
      maximumScreenSpaceError: 14, getHeight: vi.fn(() => height),
    };
    registerPhotorealisticSurface(viewer, mesh as unknown as Cesium.Cesium3DTileset);
    return mesh;
  };
  return { viewer, camera, scene, maps, changes, opts, attach };
}

describe('flight to the selected surface', () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('keeps the precise target centered even across the dateline and an obstructed approach', () => {
    const site = Cesium.Cartographic.fromDegrees(179.99995, 79, 62);
    const pose = closeUpPose(site, -Math.PI / 2, 'photorealistic', () => 114);
    const eye = Cesium.Cartographic.fromCartesian(pose.destination);
    expect(eye.longitude).toBeLessThan(0);
    expect(eye.height).toBeGreaterThan(120);
    const target = Cesium.Cartographic.toCartesian(site);
    const ray = new Cesium.Ray(pose.destination, pose.orientation.direction);
    const center = Cesium.Ray.getPoint(ray, Cesium.Cartesian3.distance(pose.destination, target));
    expect(Cesium.Cartesian3.distance(center, target)).toBeLessThan(0.01);
    expect(Cesium.Cartesian3.dot(pose.orientation.up, pose.orientation.direction)).toBeCloseTo(0);
  });

  it('frames the street and roof without changing the heading when the approach is clear', () => {
    const site = Cesium.Cartographic.fromDegrees(-73.98, 40.76, 65);
    const target = Cesium.Cartographic.toCartesian(site);
    const pose = closeUpPose(site, 0, 'photorealistic', () => 65);
    const eye = Cesium.Cartographic.fromCartesian(pose.destination);
    expect(eye.longitude).toBeCloseTo(site.longitude, 8);
    expect(eye.latitude).toBeLessThan(site.latitude);
    expect(eye.height).toBeCloseTo(117);
    expect(Cesium.Cartesian3.distance(target, pose.destination)).toBeCloseTo(Math.hypot(84, 52));
  });

  it('looks around a narrow tower between the target and the camera instead of flying above the skyline', () => {
    const site = Cesium.Cartographic.fromDegrees(-73.98, 40.76, 65);
    const target = Cesium.Cartographic.toCartesian(site);
    const pick = vi.fn((p: Cesium.Cartographic) =>
      Math.abs(p.longitude - site.longitude) < 0.000002 && p.latitude < site.latitude - 0.000008 ? 260 : 65);
    const pose = closeUpPose(site, 0, 'photorealistic', pick);
    const eye = Cesium.Cartographic.fromCartesian(pose.destination);
    expect(Math.abs(eye.longitude - site.longitude)).toBeGreaterThan(0.000002);
    expect(eye.height).toBeCloseTo(117);
    const line = new Cesium.Ray(pose.destination, pose.orientation.direction);
    const center = Cesium.Ray.getPoint(line, Cesium.Cartesian3.distance(target, pose.destination));
    expect(Cesium.Cartesian3.distance(center, target)).toBeLessThan(0.01);
    expect(pick.mock.calls.length).toBeLessThanOrEqual(12);
  });

  it('leaves extra clearance when neighboring geometry is still missing', () => {
    const site = Cesium.Cartographic.fromDegrees(0, 0, 40);
    const pose = closeUpPose(site, 0, 'photorealistic', () => undefined);
    expect(Cesium.Cartographic.fromCartesian(pose.destination).height).toBeCloseTo(116);
  });

  it('never chooses an unmeasured side street just because the known approach needs more clearance', () => {
    const site = Cesium.Cartographic.fromDegrees(0, 0, 40);
    const pose = closeUpPose(site, 0, 'photorealistic', p =>
      Math.abs(p.longitude) < 0.0000001 ? 94 : undefined);
    const eye = Cesium.Cartographic.fromCartesian(pose.destination);
    expect(eye.longitude).toBeCloseTo(site.longitude, 8);
    expect(eye.height).toBeGreaterThan(116);
  });

  it('uses a single instant aerial view without a Google tileset or terrain', async () => {
    const { viewer, camera, changes, opts } = setup();
    flyToRooftop(viewer, point, opts);
    await Promise.resolve();
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'aerial' });
    expect(camera.flyTo).toHaveBeenCalledOnce();
    const flight = camera.flyTo.mock.calls[0]![0];
    expect(flight.duration).toBe(0);
    expect(Cesium.Cartographic.fromCartesian(flight.destination as Cesium.Cartesian3).height).toBeCloseTo(145);
  });

  it('keeps its distance from a coarse map, unless there are buildings to look at', async () => {
    const { viewer, scene, camera, maps, opts, attach } = setup();
    // One that goes all the way down is clear from anywhere.
    expect(clearDistance(viewer)).toBe(0);
    const height = () => Cesium.Cartographic.fromCartesian(
      camera.flyTo.mock.calls.at(-1)![0].destination as Cesium.Cartesian3).height;
    maps.splice(0, 1,
      { show: true, imageryProvider: { maximumLevel: 0 } },
      { show: false, imageryProvider: { maximumLevel: 19 } },
      { show: true, imageryProvider: { maximumLevel: 14 } },
      Object.assign({ show: true, imageryProvider: { maximumLevel: 18 } }, { [ATLAS_LAYER_TAG]: 'sea-marks' }));
    const clear = clearDistance(viewer);
    // At that distance one pixel of the map, 9.55 m wide, covers 1.3 of the screen.
    expect(clear * 2 * Math.tan(Math.PI / 6) / 1280).toBeCloseTo(9.55 / 1.3, 2);
    flyToRooftop(viewer, point, opts);
    await Promise.resolve();
    expect(height() / clear).toBeCloseTo(1, 2);
    // A tall screen is measured along its long side, and shows the same detail from closer.
    Object.assign(scene.canvas, { clientWidth: 402, clientHeight: 874 });
    expect(clearDistance(viewer) / clear).toBeCloseTo(874 / 1280, 5);
    // The picture kept for days without a network is never clear, so there is a limit.
    maps[2]!.show = false;
    expect(clearDistance(viewer)).toBe(20_000);
    maps[2]!.show = true;
    attach(78);
    expect(clearDistance(viewer)).toBe(0);
    flyToRooftop(viewer, point, opts);
    await vi.waitFor(() => expect(height()).toBeCloseTo(130));
  });

  it('uses the active terrain sample and ignores unrelated user models', async () => {
    const { viewer, camera, scene, changes, opts } = setup();
    viewer.terrainProvider = {} as Cesium.TerrainProvider;
    scene.globe.getHeight.mockReturnValue(1264);
    flyToRooftop(viewer, point, opts);
    await Promise.resolve();
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'terrain', heightMetres: 1264 });
    expect(scene.pickPosition).not.toHaveBeenCalled();
    const destination = camera.flyTo.mock.calls[0]![0].destination as Cesium.Cartesian3;
    expect(Cesium.Cartographic.fromCartesian(destination).height).toBeCloseTo(1409);
  });

  it('approaches a loaded Google mesh and distinguishes its surface from a confirmed roof', async () => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    attach(78);
    opts.reduceMotion = false;
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(10);
    expect(camera.flyTo).toHaveBeenCalledTimes(2);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'photorealistic', heightMetres: 78 });
    expect(changes.at(-1)?.message).not.toMatch(/roof/i);
    expect(scene.postRender.numberOfListeners).toBe(0);
    const destination = camera.flyTo.mock.calls[1]![0].destination as Cesium.Cartesian3;
    expect(Cesium.Cartographic.fromCartesian(destination).height).toBeCloseTo(130);
    expect(centerSurface(viewer)).toEqual(Cesium.Cartographic.toCartesian(location));
  });

  it('keeps one request alive from a pending root through the close-up detail pass', async () => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    opts.buildings = true;
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(5_200);
    expect(camera.flyTo).toHaveBeenCalledOnce();
    expect(changes.at(-1)?.phase).toBe('sampling');
    const mesh = attach(52);
    mesh.tilesLoaded = false;
    scene.postRender.raiseEvent();
    await vi.advanceTimersByTimeAsync(1_300);
    expect(mesh.getHeight).not.toHaveBeenCalled();
    mesh.tilesLoaded = true;
    scene.postRender.raiseEvent();
    await vi.advanceTimersByTimeAsync(1);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'photorealistic', heightMetres: 52 });
    expect(changes.filter(s => s.phase === 'arrived')).toHaveLength(1);
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(camera.flyTo).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds the city view through a cold load and ignores a stable parent below a tower', async () => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    const mesh = attach(-22);
    mesh.show = false;
    mesh.tilesLoaded = false;
    scene.globe.show = true;
    const tileVisible = new Cesium.Event();
    Object.assign(mesh, { tileVisible });
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(10_500);
    expect(camera.flyTo).toHaveBeenCalledOnce();
    expect(mesh.getHeight).not.toHaveBeenCalled();
    mesh.show = true;
    scene.globe.show = false;
    scene.postRender.raiseEvent();
    const bounds = new Cesium.BoundingSphere(Cesium.Cartesian3.fromDegrees(point.lon, point.lat, 366), 80);
    const frame = (geometricError: number) => tileVisible.raiseEvent({
      geometricError, content: { trianglesLength: 50 }, boundingSphere: bounds,
    });
    await vi.advanceTimersByTimeAsync(1_500);
    for (const error of [10_000, 10_000, 4, 4]) {
      frame(error);
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(camera.flyTo).toHaveBeenCalledOnce();
    mesh.getHeight.mockReturnValue(366);
    for (let i = 0; i < 2; i++) {
      frame(4);
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'photorealistic', heightMetres: 366 });
    expect(camera.flyTo).toHaveBeenCalledTimes(2);
    expect(tileVisible.numberOfListeners).toBe(0);
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('lands on the aerial map immediately when both building providers fail', async () => {
    vi.useFakeTimers();
    const { viewer, changes, opts } = setup();
    opts.buildings = true;
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(50);
    markBuildingFailure(viewer);
    await vi.advanceTimersByTimeAsync(10);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'aerial' });
    expect(changes.at(-1)?.message).toContain('Buildings unavailable');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('continues down to the roof on the first click when Google only resolves it from the aerial position', async () => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    const mesh = attach();
    mesh.tilesLoaded = false;
    opts.reduceMotion = false;
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(8_500);
    expect(changes.filter(s => s.phase === 'arrived')).toHaveLength(0);
    const heights = () => camera.flyTo.mock.calls.map(([flight]) =>
      Math.round(Cesium.Cartographic.fromCartesian(flight.destination as Cesium.Cartesian3).height));
    expect(heights()).toEqual([680, 145]);
    mesh.getHeight.mockReturnValue(92);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(heights()).toEqual([680, 145, 144]);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'photorealistic', heightMetres: 92 });
    expect(changes.filter(s => s.phase === 'arrived')).toHaveLength(1);
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tries the near view again after a settled frame without a local mesh hit', async () => {
    vi.useFakeTimers();
    const { viewer, camera, changes, opts, attach } = setup();
    const mesh = attach();
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(changes.at(-1)?.phase).toBe('sampling');
    mesh.getHeight.mockReturnValue(76);
    await vi.advanceTimersByTimeAsync(500);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'photorealistic', heightMetres: 76 });
    expect(camera.flyTo).toHaveBeenCalledTimes(3);
  });

  it('can land on stable local geometry while other blocks are streaming', async () => {
    vi.useFakeTimers();
    const { viewer, scene, changes, opts, camera, attach } = setup();
    camera.positionWC = Cesium.Cartesian3.fromDegrees(point.lon, point.lat, 175);
    const mesh = attach(92);
    mesh.tilesLoaded = false;
    mesh.getHeight.mockReturnValueOnce(41);
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(1_550);
    scene.postRender.raiseEvent();
    scene.postRender.raiseEvent();
    expect(mesh.getHeight).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(510);
    scene.postRender.raiseEvent();
    expect(changes.at(-1)?.phase).toBe('sampling');
    await vi.advanceTimersByTimeAsync(510);
    scene.postRender.raiseEvent();
    await vi.advanceTimersByTimeAsync(1);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'photorealistic', heightMetres: 92 });
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(camera.flyTo).toHaveBeenCalledOnce();
  });

  it.each(['missing', 'stalled', 'unsupported'])('stops at the aerial position when mesh height is %s', async (problem) => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    const mesh = attach();
    if (problem === 'stalled') mesh.tilesLoaded = false;
    if (problem === 'unsupported') mesh.getHeight.mockImplementation(() => { throw new Error(); });
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(problem === 'stalled' ? 14_600 : 4_100);
    expect(changes.at(-1)).toMatchObject({ phase: 'arrived', surface: 'aerial' });
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    expect(camera.flyTo).toHaveBeenCalledTimes(2);
  });

  it('does not resume the descent after a gesture during the near pass', async () => {
    vi.useFakeTimers();
    const { viewer, camera, scene, changes, opts, attach } = setup();
    const mesh = attach();
    mesh.tilesLoaded = false;
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(camera.flyTo).toHaveBeenCalledTimes(2);
    scene.canvas.dispatchEvent(new Event('wheel'));
    mesh.tilesLoaded = true;
    mesh.getHeight.mockReturnValue(67);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(camera.flyTo).toHaveBeenCalledTimes(2);
    expect(changes.at(-1)?.phase).toBe('cancelled');
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not move the camera after a cancelled wait for the Google root', async () => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    opts.buildings = true;
    const cancel = flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(1);
    cancel();
    const mesh = attach(61);
    scene.postRender.raiseEvent();
    await vi.advanceTimersByTimeAsync(12_500);
    expect(camera.flyTo).toHaveBeenCalledOnce();
    expect(mesh.getHeight).not.toHaveBeenCalled();
    expect(changes.at(-1)?.phase).toBe('cancelled');
    expect(scene.postRender.numberOfListeners).toBe(0);
  });

  it('cancels a pending height lookup when the user takes the globe', async () => {
    vi.useFakeTimers();
    const { viewer, scene, camera, changes, opts, attach } = setup();
    attach(140).tilesLoaded = false;
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(10);
    scene.canvas.dispatchEvent(new Event('pointerdown'));
    await vi.advanceTimersByTimeAsync(3000);
    expect(changes.at(-1)?.phase).toBe('cancelled');
    expect(camera.flyTo).toHaveBeenCalledOnce();
    expect(scene.postRender.numberOfListeners).toBe(0);
    expect(scene.morphStart.numberOfListeners).toBe(0);
  });

  it('reserves finer detail for the measured roof even at high elevation, then releases it on zoom out', async () => {
    vi.useFakeTimers();
    const { viewer, camera, scene, attach, opts } = setup();
    const mesh = attach(1_650);
    const remove = mountAltitudeDetail(viewer);
    flyToRooftop(viewer, point, opts);
    await vi.advanceTimersByTimeAsync(1);
    camera.positionWC = camera.flyTo.mock.calls.at(-1)![0].destination as Cesium.Cartesian3;
    camera.positionCartographic = Cesium.Cartographic.fromCartesian(camera.positionWC);
    scene.preRender.raiseEvent();
    expect(mesh.maximumScreenSpaceError).toBe(1.5);
    scene.canvas.clientWidth = 390;
    scene.preRender.raiseEvent();
    expect(mesh.maximumScreenSpaceError).toBe(2.5);
    camera.positionWC = Cesium.Cartesian3.fromDegrees(point.lon, point.lat, 2_000);
    camera.positionCartographic = Cesium.Cartographic.fromCartesian(camera.positionWC);
    scene.preRender.raiseEvent();
    expect(mesh.maximumScreenSpaceError).toBe(4);
    remove();
  });

  it('loads the hidden city at block scale and restores near-field detail at the handoff', () => {
    const { viewer, camera, scene, attach } = setup();
    const mesh = attach(367);
    camera.positionCartographic.height = 680;
    mesh.show = false;
    const remove = mountAltitudeDetail(viewer);
    expect(mesh.maximumScreenSpaceError).toBe(7);
    mesh.show = true;
    scene.preRender.raiseEvent();
    expect(mesh.maximumScreenSpaceError).toBe(2.5);
    remove();
  });

  it('selects near-field detail on descent and releases it in orbit', () => {
    const { viewer, camera, scene, attach } = setup();
    const mesh = attach(48);
    const remove = mountAltitudeDetail(viewer);
    camera.positionCartographic.height = 185;
    scene.preRender.raiseEvent();
    expect(scene.globe.maximumScreenSpaceError).toBeLessThan(2);
    expect(mesh.maximumScreenSpaceError).toBeLessThan(detailAt(185, true).mesh);
    camera.positionCartographic.height = 9_000_000;
    scene.preRender.raiseEvent();
    expect(scene.globe.maximumScreenSpaceError).toBe(2);
    expect(mesh.maximumScreenSpaceError).toBeGreaterThan(10);
    remove();
    expect(scene.preRender.numberOfListeners).toBe(0);
  });
});

it('aims above the modeled OSM building with the terrain still visible', async () => {
  const { scene, viewer, changes, opts, camera } = setup();
  const mesh = { show: true, tilesLoaded: true, isDestroyed: () => false, getHeight: () => 65 };
  const remove = registerBuildingSurface(viewer, mesh as unknown as Cesium.Cesium3DTileset, 'osm');
  flyToRooftop(viewer, point, { ...opts, buildings: true });
  await vi.waitFor(() => expect(changes.at(-1)?.phase).toBe('arrived'));
  expect(scene.globe.show).toBe(true);
  expect(changes.at(-1)).toMatchObject({ surface: 'osm', heightMetres: 65, message: expect.stringMatching(/OpenStreetMap/) });
  const pose = camera.flyTo.mock.calls.at(-1)![0].destination as Cesium.Cartesian3;
  expect(Cesium.Cartographic.fromCartesian(pose).height).toBeCloseTo(240, 1);
  remove();
});
