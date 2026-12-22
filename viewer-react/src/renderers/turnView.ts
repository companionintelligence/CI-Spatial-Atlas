import * as Cesium from 'cesium';
import { centerSurface } from './rooftop.js';

function middleOfTheScreen(viewer: Cesium.Viewer): Cesium.Cartesian3 | undefined {
  // On the flat map Cesium also finds ground for a camera that looks at the sky: behind it.
  const sky = viewer.scene.mode !== Cesium.SceneMode.SCENE3D && viewer.camera.pitch >= 0;
  return sky ? undefined : centerSurface(viewer);
}

/** From the camera to a point on the ground. The flat map with height has coordinates of its own, in
 *  which the camera is measured there, while a point on the ground always comes in those of the Earth. */
function distanceTo({ camera, scene }: Cesium.Viewer, target: Cesium.Cartesian3): number {
  if (scene.mode === Cesium.SceneMode.SCENE3D) return Cesium.Cartesian3.distance(camera.positionWC, target);
  const { mapProjection } = scene;
  return Cesium.Cartesian3.distance(
    mapProjection.project(camera.positionCartographic),
    mapProjection.project(Cesium.Cartographic.fromCartesian(target)),
  );
}

function turnAround(viewer: Cesium.Viewer, target: Cesium.Cartesian3, view: (range: number) => [heading: number, pitch: number]) {
  const { camera } = viewer;
  const range = distanceTo(viewer, target);
  if (!Number.isFinite(range) || range <= 0) return false;
  const [heading, pitch] = view(range);
  camera.lookAt(target, new Cesium.HeadingPitchRange(heading, pitch, range));
  camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
  return true;
}

function turnOnTheSpot({ camera }: Cesium.Viewer, heading: number, pitch: number) {
  camera.setView({
    destination: Cesium.Cartographic.toCartesian(camera.positionCartographic),
    orientation: { heading, pitch, roll: 0 },
  });
}

/** North up, with the same place in the middle of the screen. */
export function northUp(viewer: Cesium.Viewer): void {
  const { camera, scene } = viewer;
  const target = middleOfTheScreen(viewer);
  const turned = target && turnAround(viewer, target, () => [0, scene.mode === Cesium.SceneMode.SCENE3D
    ? -Math.PI / 2 + Cesium.Cartesian3.angleBetween(
      Cesium.Cartesian3.subtract(camera.positionWC, target, new Cesium.Cartesian3()),
      scene.globe.ellipsoid.geodeticSurfaceNormal(target))
    : camera.pitch]);
  if (!turned) turnOnTheSpot(viewer, 0, camera.pitch);
  scene.requestRender();
}

/** Look at the middle of the screen from the side, or from straight above again. */
export function tiltView(viewer: Cesium.Viewer, sideways: boolean): void {
  const { camera, scene } = viewer;
  const { longitude, latitude } = camera.positionCartographic;
  const target = middleOfTheScreen(viewer) ||
    (Number.isFinite(latitude) && Number.isFinite(longitude) && Cesium.Cartesian3.fromRadians(longitude, latitude));
  const turned = target && turnAround(viewer, target, (range) => [camera.heading, sideways
    ? Cesium.Math.toRadians(range > 4_000_000 ? -65 : range > 1_000_000 ? -55 : -45) : -Math.PI / 2]);
  if (!turned) turnOnTheSpot(viewer, camera.heading, Cesium.Math.toRadians(sideways ? -45 : -90));
  scene.requestRender();
}
