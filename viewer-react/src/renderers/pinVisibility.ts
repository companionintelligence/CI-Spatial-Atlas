import * as Cesium from 'cesium';
import { aboveHorizon } from './horizon.js';

type View = { mode: Cesium.SceneMode; camera: Pick<Cesium.Camera, 'positionWC' | 'positionCartographic'> };

export function pinVisible(scene: View, position: Cesium.Cartesian3): boolean {
  if (scene.mode === Cesium.SceneMode.MORPHING) return false;
  return scene.mode !== Cesium.SceneMode.SCENE3D || aboveHorizon(scene.camera.positionWC, position);
}

/** Atlas draws markers above local terrain. Exclude hidden markers before
 * Cesium updates its visualizers, so drawing, hover and picking agree even
 * when the photorealistic tileset replaces the globe's depth buffer.
 * Memory and place layers rebuild as a unit. Only rescan their fixed anchors
 * when the eye moves. Drawing and device layers edit positions in place. */
export function bindPinVisibility(source: Cesium.CustomDataSource, scene: View, fixedLayer = false) {
  const eye = new Cesium.Cartesian3();
  const scratch = new Cesium.Cartesian3();
  let mode: Cesium.SceneMode | undefined;
  const route = source.entities.getById('atlas-route');
  const traveler = source.entities.getById('atlas-traveler');
  source.update = (time) => {
    const moved = mode !== scene.mode || !Cesium.Cartesian3.equals(eye, scene.camera.positionWC);
    if (moved || !fixedLayer) {
      mode = scene.mode;
      Cesium.Cartesian3.clone(scene.camera.positionWC, eye);
      for (const pin of source.entities.values) {
        if (pin === traveler || !(pin.point || pin.label || pin.billboard)) continue;
        const position = pin.position?.getValue(time, scratch);
        const visible = !!position && pinVisible(scene, position);
        if (pin.show !== visible) pin.show = visible;
      }
      // The legacy route is raised by 30 m. Avoid floating across a rooftop.
      if (route) route.show = mode !== Cesium.SceneMode.SCENE3D || scene.camera.positionCartographic.height >= 3000;
    }
    if (traveler) {
      const position = traveler.position?.getValue(time, scratch);
      traveler.show = (!route || route.show) && !!position && pinVisible(scene, position);
    }
    return true;
  };
}
