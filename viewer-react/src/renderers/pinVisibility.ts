import * as Cesium from 'cesium';
import { aboveHorizon, anchorAboveHorizon, horizonAnchor } from './horizon.js';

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
export function bindPinVisibility(
  source: Cesium.CustomDataSource, scene: View, fixedLayer = false,
  layout?: (time: Cesium.JulianDate) => void,
) {
  const eye = new Cesium.Cartesian3();
  const scratch = new Cesium.Cartesian3();
  let mode: Cesium.SceneMode | undefined;
  // Fixed anchors in flat form: scaled x, y, z and the horizon limit for each
  // pin. One pass over plain numbers replaces a property lookup per pin.
  let fixed: Cesium.Entity[] = [];
  let anchors = new Float64Array(0);
  let cached = -1;
  const readAnchors = (time: Cesium.JulianDate) => {
    fixed = source.entities.values.filter(pin => pin !== traveler && !!(pin.point || pin.label || pin.billboard));
    anchors = new Float64Array(fixed.length * 4);
    fixed.forEach((pin, i) => {
      const position = pin.position?.getValue(time, scratch);
      if (position) horizonAnchor(position, anchors, i * 4);
      else anchors[i * 4 + 3] = Infinity;
    });
    cached = source.entities.values.length;
  };
  const routes = source.entities.values.filter((e) => String(e.id).startsWith('atlas-route'));
  const route = routes[0];
  const traveler = source.entities.getById('atlas-traveler');
  source.update = (time) => {
    const moved = mode !== scene.mode || !Cesium.Cartesian3.equals(eye, scene.camera.positionWC);
    if (moved || !fixedLayer) {
      mode = scene.mode;
      Cesium.Cartesian3.clone(scene.camera.positionWC, eye);
      if (fixedLayer) {
        if (cached !== source.entities.values.length) readAnchors(time);
        const solid = mode === Cesium.SceneMode.SCENE3D, still = mode !== Cesium.SceneMode.MORPHING;
        for (let i = 0; i < fixed.length; i++) {
          const limit = anchors[i * 4 + 3]!;
          const visible = still && limit !== Infinity && (!solid || anchorAboveHorizon(eye, anchors, i * 4));
          const pin = fixed[i]!;
          if (pin.show !== visible) pin.show = visible;
        }
      } else for (const pin of source.entities.values) {
        if (pin === traveler || !(pin.point || pin.label || pin.billboard)) continue;
        const position = pin.position?.getValue(time, scratch);
        const visible = !!position && pinVisible(scene, position);
        if (pin.show !== visible) pin.show = visible;
      }
      // The legacy route is raised by 30 m. Avoid floating across a rooftop.
      for (const line of routes) line.show = mode !== Cesium.SceneMode.SCENE3D || scene.camera.positionCartographic.height >= 3000;
    }
    if (traveler) {
      const position = traveler.position?.getValue(time, scratch);
      traveler.show = (!route || route.show) && !!position && pinVisible(scene, position);
    }
    layout?.(time);
    return true;
  };
}

export const MEMORY_LABEL_FONT = '600 13px Manrope, sans-serif';
const labelOffsets = [-18, 42, -44, 68]; // Bottom-aligned, nearest above/below first.

/** A depth-independent point can paint over the selected title. Find a clear
 * slot beside the pin, retaining every other memory as a visible pick target.
 * Only the focused label ever needs layout, and only as the view changes. */
export function memoryLabelLayout(
  source: Cesium.CustomDataSource, scene: Cesium.Scene, focusedId: () => string | null,
) {
  const view = new Cesium.Matrix4();
  const projection = new Cesium.Matrix4();
  const world = new Cesium.Cartesian3();
  const anchor = new Cesium.Cartesian2(), screen = new Cesium.Cartesian2();
  const hits = labelOffsets.map(() => 0);
  let previous: Cesium.Entity | undefined;
  let width = 0, height = 0, halfWidth = 0;
  let measure: CanvasRenderingContext2D | null = null;
  return (time: Cesium.JulianDate) => {
    const id = focusedId();
    const pin = id && source.entities.getById(`mem:${id}`);
    if (!pin || !pin.isShowing || !pin.label) { previous = undefined; return; }
    const { camera, canvas } = scene;
    const matrix = camera.frustum.projectionMatrix;
    if (previous === pin && width === canvas.clientWidth && height === canvas.clientHeight &&
      Cesium.Matrix4.equals(view, camera.viewMatrix) && Cesium.Matrix4.equals(projection, matrix)) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    Cesium.Matrix4.clone(camera.viewMatrix, view);
    Cesium.Matrix4.clone(matrix, projection);
    if (previous !== pin) {
      measure ??= document.createElement('canvas').getContext('2d');
      if (!measure) return;
      previous = pin;
      measure.font = MEMORY_LABEL_FONT;
      halfWidth = Math.ceil(measure.measureText(pin.label.text?.getValue(time) ?? '').width / 2) + 10;
    }
    const position = pin.position?.getValue(time, world);
    if (!position) return;
    const distance = Cesium.Cartesian3.distance(camera.positionWC, position);
    if (scene.mode === Cesium.SceneMode.SCENE3D && (distance < 800 || distance > 600_000)) return;
    if (!scene.cartesianToCanvasCoordinates(position, anchor) ||
      anchor.x < 0 || anchor.x > width || anchor.y < 0 || anchor.y > height) return;
    // The 13 px single-line title and background occupy about 24 px.
    // Reserve another 10 px for the edge of a neighbouring outlined pin.
    const inset = Math.min(halfWidth + 5, width / 2);
    const x = Math.round(Cesium.Math.clamp(anchor.x, inset, width - inset) - anchor.x);
    for (let i = 0; i < hits.length; i++) {
      const bottom = anchor.y + labelOffsets[i];
      hits[i] = bottom < 26 || bottom > height - 4 ? Infinity : 0;
    }
    for (const other of source.entities.values) {
      if (other === pin || !other.isShowing || !other.point || !other.position?.getValue(time, world)) continue;
      if (!scene.cartesianToCanvasCoordinates(world, screen) || Math.abs(screen.x - anchor.x - x) > halfWidth + 9) continue;
      for (let i = 0; i < hits.length; i++) {
        if (Math.abs(screen.y - anchor.y - labelOffsets[i] + 12) < 22) hits[i]++;
      }
    }
    const y = labelOffsets[hits.indexOf(Math.min(...hits))];
    const offset = pin.label.pixelOffset as Cesium.ConstantProperty;
    offset.getValue(time, screen);
    if (screen.x !== x || screen.y !== y) offset.setValue(Cesium.Cartesian2.fromElements(x, y, screen));
  };
}
