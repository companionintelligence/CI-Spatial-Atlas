import * as Cesium from 'cesium';
import { isAtlasManagedImagery } from '../layers/cesium.js';

type Place = { lat?: number | null; lon?: number | null };
type Surface = 'aerial' | 'terrain' | 'photorealistic' | 'osm';
export interface RooftopStatus {
  phase: 'sampling' | 'flying' | 'arrived' | 'cancelled' | 'unavailable';
  surface: Surface;
  message: string;
  /** Ellipsoidal surface height, never a claim about the height of a building. */
  heightMetres?: number;
}
export interface RooftopOptions {
  buildings: boolean;
  reduceMotion: boolean;
  onStatus?: (status: RooftopStatus) => void;
}

// Track the building surface installed by this viewer. Scene-wide depth queries
// also include pins, paths and user models, which are unreliable for elevation.
const surfaces = new WeakMap<Cesium.Viewer, Cesium.Cesium3DTileset>();
const providerFailed = new WeakSet<Cesium.Viewer>();
/** A failed provider can immediately release a pending descent to the aerial
 * fallback. Unregistering a mesh alone may be a handoff to OSM. */
export function markBuildingFailure(viewer: Cesium.Viewer) {
  providerFailed.add(viewer);
  if (!viewer.isDestroyed()) viewer.scene.requestRender();
}
const outlines = new WeakSet<Cesium.Cesium3DTileset>();
// Use actual camera-to-site distance. A high-altitude city still needs
// close-up detail, and looking down from orbit should release that budget.
const closeTargets = new WeakMap<Cesium.Cesium3DTileset, Cesium.Cartesian3>();
export function registerBuildingSurface(viewer: Cesium.Viewer, tileset: Cesium.Cesium3DTileset, kind: 'osm' | 'photorealistic') {
  if (kind === 'osm') outlines.add(tileset);
  providerFailed.delete(viewer);
  surfaces.set(viewer, tileset);
  return () => { if (surfaces.get(viewer) === tileset) surfaces.delete(viewer); };
}

export function registerPhotorealisticSurface(viewer: Cesium.Viewer, tileset: Cesium.Cesium3DTileset) {
  return registerBuildingSurface(viewer, tileset, 'photorealistic');
}

function activeMesh(viewer: Cesium.Viewer): Cesium.Cesium3DTileset | undefined {
  const tileset = surfaces.get(viewer);
  return tileset && !tileset.isDestroyed() && tileset.show && (outlines.has(tileset) || !viewer.scene.globe.show) ? tileset : undefined;
}

/** Keep a tilted close-up centered on the visible mesh during subsequent
 * zoom/tilt gestures. The globe may be hidden underneath Google 3D Tiles. */
export function centerSurface(viewer: Cesium.Viewer): Cesium.Cartesian3 | undefined {
  if (viewer.isDestroyed()) return;
  const { scene, camera } = viewer;
  const pixel = new Cesium.Cartesian2(scene.canvas.clientWidth / 2, scene.canvas.clientHeight / 2);
  if (activeMesh(viewer) && scene.pickPositionSupported) {
    const mesh = scene.pickPosition(pixel);
    if (mesh && Number.isFinite(Cesium.Cartesian3.magnitude(mesh))) return mesh;
  }
  const ray = camera.getPickRay(pixel);
  return (ray && scene.globe.pick(ray, scene)) || camera.pickEllipsoid(pixel, scene.globe.ellipsoid);
}

/** Surface location under the reticle. Picking can fail while projections
 * are morphing or if a tilted camera is pointed above the horizon. */
export function cameraViewTarget(viewer: Cesium.Viewer) {
  try {
    const hit = centerSurface(viewer);
    if (!hit) return;
    const point = Cesium.Cartographic.fromCartesian(hit);
    if (!point) return;
    return { lat: Cesium.Math.toDegrees(point.latitude), lon: Cesium.Math.toDegrees(point.longitude) };
  } catch { return; }
}

/** Reserve the most detailed tiles for the near field. A wider tolerance
 * while orbiting avoids requesting street detail across an entire continent. */
export function detailAt(height: number, compact: boolean, nearPhoto = false) {
  if (nearPhoto) return { ground: compact ? 1.25 : 1, mesh: compact ? 2.5 : 1.5 };
  if (height < 3_000) return { ground: compact ? 1.25 : 1, mesh: compact ? 4 : 2.5 };
  if (height < 30_000) return { ground: compact ? 1.6 : 1.3, mesh: compact ? 7 : 5 };
  if (height < 250_000) return { ground: 1.75, mesh: 9 };
  return { ground: 2, mesh: 14 };
}

export function mountAltitudeDetail(viewer: Cesium.Viewer) {
  const { scene, camera } = viewer;
  const original = scene.globe.maximumScreenSpaceError;
  const update = () => {
    const height = camera.positionCartographic.height;
    const mesh = surfaces.get(viewer);
    const target = mesh && closeTargets.get(mesh);
    const nearPhoto = target && Cesium.Cartesian3.distanceSquared(camera.positionWC, target) < 180 * 180;
    const quality = detailAt(height, scene.canvas.clientWidth < 720, nearPhoto);
    if (scene.globe.maximumScreenSpaceError !== quality.ground) {
      scene.globe.maximumScreenSpaceError = quality.ground;
    }
    if (mesh && !mesh.isDestroyed()) {
      // A city at full close-up detail can exhaust the cache before Cesium
      // selects even one complete child level. Get a coherent block first.
      const error = mesh.show ? quality.mesh : Math.max(7, quality.mesh);
      if (mesh.maximumScreenSpaceError !== error) mesh.maximumScreenSpaceError = error;
    }
  };
  update();
  const remove = scene.preRender.addEventListener(update);
  return () => {
    remove();
    if (!viewer.isDestroyed()) scene.globe.maximumScreenSpaceError = original;
  };
}

/** The last level of the open maps, about ten metres a pixel. */
const COARSE_LEVEL = 14;
/** Metres a pixel at level 0. Every level halves them. */
const LEVEL_0 = 156_543;
/** Pixels of the screen that one of the map may cover before the picture turns soft. */
const STRETCH = 1.3;

/**
 * How far the camera has to stay from the ground for the map to be clear on this screen, in metres.
 * 0 with 3D buildings, and on a map that goes all the way down. Layers people add don't count.
 */
export function clearDistance(viewer: Cesium.Viewer): number {
  if (viewer.isDestroyed() || activeMesh(viewer)) return 0;
  const { camera, imageryLayers, scene: { canvas } } = viewer;
  let level = 0;
  for (let i = 0; i < imageryLayers.length; i++) {
    const layer = imageryLayers.get(i);
    if (!layer.show || isAtlasManagedImagery(layer)) continue;
    // A provider that names no last level, or is still on its way, may go all the way down.
    level = Math.max(level, layer.imageryProvider?.maximumLevel ?? Infinity);
  }
  if (level > COARSE_LEVEL) return 0;
  const fov = (camera.frustum as Partial<Cesium.PerspectiveFrustum>).fov ?? Math.PI / 3;
  const pixels = Math.max(canvas.clientWidth, canvas.clientHeight);
  // The picture that is left without a network has no detail to back off to.
  return Math.min(20_000, LEVEL_0 / 2 ** level / STRETCH * pixels / (2 * Math.tan(fov / 2)));
}

const usable = (height?: number): height is number =>
  height != null && Number.isFinite(height) && height >= -500 && height <= 10_000;

function safeHeight(read: () => number | undefined) {
  try { return read(); } catch { return undefined; }
}

/** Look back at the exact coordinate, including at the poles and dateline.
 * Sample the approach as well as the target. A higher ridge or a neighboring
 * building should lift the camera instead of leaving it inside the geometry. */
export function closeUpPose(
  site: Cesium.Cartographic, heading: number, mode: Surface | 'approach' | { clear: number },
  sample?: (point: Cesium.Cartographic) => number | undefined,
) {
  const target = Cesium.Cartographic.toCartesian(site);
  const local = Cesium.Transforms.eastNorthUpToFixedFrame(target);
  // At 60° horizontal FOV the photo view spans about 114 m. This fits a
  // roof and its street, without magnifying a single low-resolution wall.
  const photo = mode === 'photorealistic';
  const wide = typeof mode === 'object' && mode.clear;
  const setback = mode === 'approach' ? 18 : wide ? wide * 0.4 : mode === 'osm' ? 220 : photo ? 84 : 62;
  const rise = mode === 'approach' ? 680 : wide || (mode === 'osm' ? 175 : photo ? 52 : 145);
  const candidate = (bearing: number) => {
    let lift = rise;
    let covered = true;
    const eye = (fraction: number) => Cesium.Matrix4.multiplyByPoint(local, new Cesium.Cartesian3(
      -Math.sin(bearing) * setback * fraction, -Math.cos(bearing) * setback * fraction, lift * fraction,
    ), new Cesium.Cartesian3());
    if (sample) {
      for (const fraction of photo ? [0.25, 0.5, 0.75, 1] : [0.5, 1]) {
        const obstacle = safeHeight(() => sample(Cesium.Cartographic.fromCartesian(eye(fraction))));
        if (usable(obstacle)) {
          const clearance = photo && fraction === 1 ? 15 : 8;
          lift = Math.max(lift, (obstacle - site.height + clearance) / fraction);
        } else if (photo) {
          // Missing neighbors while tiles refine are not evidence of clear air.
          covered = false;
          lift = Math.max(lift, rise + 24);
        }
      }
    }
    return { destination: eye(1), lift, covered };
  };
  let view = candidate(heading);
  if (photo && view.lift > rise + 24) {
    // Keep the reader's bearing on a clear approach. If a tower would force
    // a near-vertical view, look around it. Bound the extra picks to two
    // nearby bearings, once per flight and never on the render loop.
    for (const offset of [Math.PI / 6, -Math.PI / 6]) {
      const side = candidate(heading + offset);
      if (side.covered && side.lift + 8 < view.lift) view = side;
      if (view.lift === rise) break;
    }
  }
  const { destination } = view;
  const direction = Cesium.Cartesian3.subtract(target, destination, new Cesium.Cartesian3());
  Cesium.Cartesian3.normalize(direction, direction);
  const vertical = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(target);
  const right = Cesium.Cartesian3.cross(direction, vertical, new Cesium.Cartesian3());
  const up = Cesium.Cartesian3.cross(right, direction, new Cesium.Cartesian3());
  return { destination, orientation: { direction, up: Cesium.Cartesian3.normalize(up, up) } };
}

/** Bound every asynchronous wait and release the camera immediately when
 * another memory, a map gesture, or a projection change takes over. */
function waitFor<T>(work: Promise<T>, timeout: number, signal: AbortSignal): Promise<T | undefined> {
  return new Promise((resolve) => {
    const abort = () => finish();
    const finish = (result?: T) => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      resolve(result);
    };
    const timer = setTimeout(abort, timeout);
    signal.addEventListener('abort', abort, { once: true });
    void work.then(finish, abort);
  });
}

const flights = new WeakMap<Cesium.Viewer, () => void>();

/** A slowly refining city may never report tilesLoaded for the entire view.
 * At neighborhood scale we can use two matching local hits instead. Always
 * bind a result to the specific tileset whose geometry we measured. */
async function surfaceAtDestination(
  viewer: Cesium.Viewer, site: Cesium.Cartographic, signal: AbortSignal, stage: 'approach' | 'near',
) {
  const { scene } = viewer;
  let stop: (() => void) | undefined;
  let stopTiles: (() => void) | undefined;
  // A loaded child is sometimes still hidden behind a coarse parent. Only
  // tileVisible refers to geometry Cesium actually selected for this frame.
  const visible: Cesium.BoundingSphere[] = [];
  const sample = new Promise<{ mesh: Cesium.Cesium3DTileset; height: number } | undefined>((resolve) => {
    let checking: Cesium.Cesium3DTileset | undefined;
    let nextCheck = 0;
    let since = 0;
    let previous: number | undefined;
    stop = scene.postRender.addEventListener(() => {
      if (signal.aborted || viewer.isDestroyed()) return;
      if (providerFailed.has(viewer)) { resolve(undefined); return; }
      const mesh = activeMesh(viewer);
      const detail = visible.splice(0);
      if (!mesh) { checking = undefined; return; }
      const now = performance.now();
      if (mesh !== checking) {
        checking = mesh;
        stopTiles?.();
        stopTiles = !outlines.has(mesh) ? mesh.tileVisible?.addEventListener((tile: Cesium.Cesium3DTile) => {
          if (tile.geometricError <= 8.5 && tile.content?.trianglesLength) visible.push(tile.boundingSphere);
        }) : undefined;
        previous = undefined;
        since = now;
        nextCheck = now;
      }
      // A coarse tile can be stable while the camera is still far from
      // the roof. Only use partial geometry after the near view has loaded.
      if (!mesh.tilesLoaded && stage === 'approach' && !stopTiles) {
        // Hold the wide shot until the new provider has actually taken
        // over. A still-refining city can finish loading at block scale.
        if (now - since >= 2_000) resolve(undefined);
        return;
      }
      if (!mesh.tilesLoaded && now - since < 1_500) return;
      if (now < nextCheck) return;
      nextCheck = now + 500;
      let height: number | undefined;
      try { height = mesh.getHeight(site, scene); } catch { resolve(undefined); return; }
      if (!usable(height)) {
        previous = undefined;
        // A single miss on the first settled frame can precede a tile
        // swap. Give the near view time to draw before declaring a gap.
        if (mesh.tilesLoaded && (stage === 'approach' || now - since >= 4_000)) resolve(undefined);
        return;
      }
      if (!mesh.tilesLoaded && stopTiles) {
        const at = Cesium.Cartesian3.fromRadians(site.longitude, site.latitude, height);
        if (!detail.some(bounds => Cesium.BoundingSphere.distanceSquaredTo(bounds, at) <= 16)) {
          previous = undefined;
          return;
        }
      }
      if (mesh.tilesLoaded) { resolve({ mesh, height }); return; }
      if (usable(previous) && Math.abs(previous - height) < 1) {
        resolve({ mesh, height: Math.max(previous, height) });
        return;
      }
      previous = height;
    });
    scene.requestRender();
  });
  // Request another frame even when Cesium has no other reason to render.
  const probe = setInterval(() => {
    if (!signal.aborted && !viewer.isDestroyed()) scene.requestRender();
  }, 500);
  try {
    // Stay above the block through a cold handshake and the initial view.
    // Descending to raster height mid-load can put the camera in a tower.
    return await waitFor(sample, stage === 'approach' ? 34_000 : 12_000, signal);
  } finally {
    clearInterval(probe);
    stopTiles?.();
    stop?.();
  }
}

/** Use only an already enabled building layer. A sampled position may be a
 * tree or pavement. Without a mesh hit stay high over the terrain or raster,
 * and clearly distinguish that view from the photorealistic surface. */
export function flyToRooftop(viewer: Cesium.Viewer, place: Place, options: RooftopOptions): () => void {
  const { onStatus, reduceMotion, buildings } = options;
  const { lat, lon } = place;
  flights.get(viewer)?.();
  providerFailed.delete(viewer);
  if (viewer.isDestroyed() || viewer.scene.mode !== Cesium.SceneMode.SCENE3D ||
      lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon) ||
      Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    onStatus?.({ phase: 'unavailable', surface: 'aerial', message: 'Choose a mapped place in 3D.' });
    return () => {};
  }
  const { camera, scene } = viewer;
  const site = Cesium.Cartographic.fromDegrees(lon, lat);
  const heading = Number.isFinite(camera.heading) ? camera.heading : 0;
  const controller = new AbortController();
  const { signal } = controller;
  let surface: Surface = 'aerial';
  let flying = false;
  const current = () => !signal.aborted && !viewer.isDestroyed() && scene.mode === Cesium.SceneMode.SCENE3D;
  const finish = (phase: RooftopStatus['phase'], message: string) => {
    if (signal.aborted) return;
    controller.abort();
    flights.delete(viewer);
    if (flying && !viewer.isDestroyed()) camera.cancelFlight();
    onStatus?.({ phase, message, surface, heightMetres: surface === 'aerial' ? undefined : site.height });
  };
  const cancel = () => finish('cancelled', '');
  flights.set(viewer, cancel);
  camera.cancelFlight();
  scene.canvas.addEventListener('pointerdown', cancel, { signal });
  scene.canvas.addEventListener('wheel', cancel, { signal, passive: true });
  const stopMorph = scene.morphStart.addEventListener(cancel);
  signal.addEventListener('abort', stopMorph, { once: true });

  const fly = (pose: ReturnType<typeof closeUpPose>, seconds: number) =>
    new Promise<void>((resolve) => {
      flying = true;
      camera.flyTo({
        ...pose, duration: reduceMotion ? 0 : seconds, easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
        complete() { flying = false; resolve(); },
        cancel() { flying = false; cancel(); resolve(); },
      });
      scene.requestRender();
    });

  const run = async () => {
    onStatus?.({ phase: 'sampling', surface, message: 'Checking surface height…' });
    const terrain = viewer.terrainProvider;
    if (!(terrain instanceof Cesium.EllipsoidTerrainProvider)) {
      let height: number | undefined;
      if (terrain.availability) {
        const sample = await waitFor(Cesium.sampleTerrainMostDetailed(terrain, [site.clone()], true), 1_200, signal);
        if (!current()) return cancel();
        if (terrain === viewer.terrainProvider) height = sample?.[0]?.height;
      }
      if (!usable(height)) height = safeHeight(() => scene.globe.getHeight(site));
      if (usable(height)) { surface = 'terrain'; site.height = height; }
    }

    const aerialMessage = () => !buildings ? 'Aerial view'
      : providerFailed.has(viewer) ? 'Aerial view · Buildings unavailable. Check Map layers.'
      : surface === 'terrain' ? 'Aerial view over terrain' : 'Aerial view · No 3D surface data';
    const aerialPose = () => {
      const mesh = activeMesh(viewer);
      const clear = clearDistance(viewer);
      return closeUpPose(site, heading, clear ? { clear } : surface, position =>
        (buildings ? mesh?.getHeight(position, scene) : undefined) ?? scene.globe.getHeight(position));
    };
    let targetMesh: Cesium.Cesium3DTileset | undefined;
    if (buildings) {
      const distance = Cesium.Cartesian3.distance(camera.positionWC, Cesium.Cartographic.toCartesian(site));
      const approach = distance > 1_200 || !activeMesh(viewer);
      if (approach) {
        await fly(closeUpPose(site, heading, 'approach'), distance > 100_000 ? 1.9 : 1.1);
        if (!current()) return cancel();
      }
      onStatus?.({ phase: 'sampling', surface, message: 'Loading the 3D surface…' });
      let hit = await surfaceAtDestination(viewer, site, signal, approach ? 'approach' : 'near');
      if (!current()) return cancel();

      // Moving closer requests the detail needed to resolve the selected
      // building. Keep this one flight cancellable through the second sample.
      const visible = activeMesh(viewer);
      if (approach && !hit && !providerFailed.has(viewer) &&
          (!visible || (!outlines.has(visible) && visible.tileVisible && !visible.tilesLoaded))) {
        return finish('unavailable', 'Still waiting for building detail. Try Rooftop again.');
      }
      if (approach && !providerFailed.has(viewer) && (!hit || hit.mesh !== visible)) {
        onStatus?.({ phase: 'flying', surface, message: 'Approaching the block…' });
        await fly(aerialPose(), 1.1);
        if (!current()) return cancel();
        onStatus?.({ phase: 'sampling', surface, message: 'Refining the 3D surface…' });
        hit = await surfaceAtDestination(viewer, site, signal, 'near');
        if (!current()) return cancel();
        if (!hit || hit.mesh !== activeMesh(viewer)) return finish('arrived', aerialMessage());
      }
      if (hit && hit.mesh === activeMesh(viewer)) {
        targetMesh = hit.mesh;
        surface = outlines.has(targetMesh) ? 'osm' : 'photorealistic';
        site.height = hit.height;
        if (surface === 'photorealistic') closeTargets.set(targetMesh, Cesium.Cartographic.toCartesian(site));
      }
    }
    if (!current()) return cancel();
    const pose = targetMesh
      ? closeUpPose(site, heading, surface, position => targetMesh.getHeight(position, scene))
      : aerialPose();
    const distance = Cesium.Cartesian3.distance(camera.positionWC, pose.destination);
    onStatus?.({ phase: 'flying', surface, message: targetMesh ? 'Approaching the 3D surface…' : 'Flying to the aerial view…' });
    await fly(pose, distance > 100_000 ? 2.3 : distance > 2_000 ? 1.65 : 1.1);
    if (!current()) return cancel();
    if (targetMesh && activeMesh(viewer) !== targetMesh) return finish('unavailable', '3D imagery is no longer available.');
    finish('arrived', surface === 'osm' ? 'OpenStreetMap · Modeled building height' :
      targetMesh ? '3D surface view' : aerialMessage());
  };
  void run().catch(() => finish('unavailable', 'Could not reach this place. Try the aerial map.'));
  return cancel;
}
