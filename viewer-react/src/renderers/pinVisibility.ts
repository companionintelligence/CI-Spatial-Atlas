import * as Cesium from 'cesium';
import { aboveHorizon, anchorAboveHorizon, horizonAnchor } from './horizon.js';

type View = {
  mode: Cesium.SceneMode; camera: Pick<Cesium.Camera, 'positionWC' | 'positionCartographic'>;
  globe?: Pick<Cesium.Globe, 'show' | 'terrainProvider'>;
};

export function pinVisible(scene: View, position: Cesium.Cartesian3): boolean {
  if (scene.mode === Cesium.SceneMode.MORPHING) return false;
  return scene.mode !== Cesium.SceneMode.SCENE3D || aboveHorizon(scene.camera.positionWC, position);
}

/** Whether the map has no mountains. The photorealistic tiles have some of their own, and hide the globe. */
const isFlat = ({ globe }: Pick<View, 'globe'>) =>
  !!globe?.show && globe.terrainProvider instanceof Cesium.EllipsoidTerrainProvider;

/**
 * Where a pin is drawn. A pin that stands on the ground keeps the elevation from its file, and on a map
 * without mountains the ground is far below that.
 */
export function pinPosition(
  pin: Cesium.Entity, scene: Pick<View, 'globe'>, time: Cesium.JulianDate, result: Cesium.Cartesian3,
): Cesium.Cartesian3 | undefined {
  const position = pin.position?.getValue(time, result);
  if (!position || !isFlat(scene)) return position;
  const standing = (pin.point ?? pin.billboard ?? pin.label)?.heightReference?.getValue(time);
  return standing === Cesium.HeightReference.CLAMP_TO_GROUND
    ? Cesium.Ellipsoid.WGS84.scaleToGeodeticSurface(position, result) : position;
}

/**
 * Tells whether the pins can be at other places on the screen than when it was asked before.
 *
 * On the way from the globe to the flat map or back, Cesium goes on answering for the old one until it has
 * drawn the new one. Everything worked out before that is wrong, so the time after a change counts as well.
 */
export function viewChanges(scene: Cesium.Scene): () => boolean {
  const view = new Cesium.Matrix4();
  const projection = new Cesium.Matrix4();
  let mode: Cesium.SceneMode | undefined;
  let width = 0, height = 0;
  let flat = false, early = false;
  return () => {
    const { camera, canvas } = scene;
    const matrix = camera.frustum.projectionMatrix;
    const same = !early && mode === scene.mode && flat === isFlat(scene) &&
      width === canvas.clientWidth && height === canvas.clientHeight &&
      Cesium.Matrix4.equals(view, camera.viewMatrix) && Cesium.Matrix4.equals(projection, matrix);
    if (same) return false;
    early = mode !== undefined && mode !== scene.mode;
    mode = scene.mode;
    flat = isFlat(scene);
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    Cesium.Matrix4.clone(camera.viewMatrix, view);
    Cesium.Matrix4.clone(matrix, projection);
    return true;
  };
}

/** Atlas draws markers above local terrain. Exclude hidden markers before
 * Cesium updates its visualizers, so drawing, hover and picking agree even
 * when the photorealistic tileset replaces the globe's depth buffer.
 * Memory and place layers rebuild as a unit. Only rescan their fixed anchors
 * when the eye moves. Drawing and device layers edit positions in place. */
export function bindPinVisibility(
  source: Cesium.CustomDataSource, scene: View, fixedLayer = false,
  layout?: (time: Cesium.JulianDate) => void, room?: ReturnType<typeof pinRoom>,
) {
  const eye = new Cesium.Cartesian3();
  const scratch = new Cesium.Cartesian3();
  let mode: Cesium.SceneMode | undefined;
  // Fixed anchors in flat form: scaled x, y, z and the horizon limit for each
  // pin. One pass over plain numbers replaces a property lookup per pin.
  let fixed: Cesium.Entity[] = [];
  let anchors = new Float64Array(0);
  // Choosing a pin puts another one in its place, so their number says nothing.
  let stale = true;
  source.entities.collectionChanged.addEventListener((_all, added, removed) => {
    if (added.length || removed.length) stale = true;
  });
  const readAnchors = (time: Cesium.JulianDate) => {
    fixed = source.entities.values.filter(pin => pin !== traveler && !!(pin.point || pin.label || pin.billboard));
    anchors = new Float64Array(fixed.length * 4);
    fixed.forEach((pin, i) => {
      const position = pin.position?.getValue(time, scratch);
      if (position) horizonAnchor(position, anchors, i * 4);
      else anchors[i * 4 + 3] = Infinity;
    });
    stale = false;
  };
  const route = source.entities.getById('atlas-route');
  const traveler = source.entities.getById('atlas-traveler');
  source.update = (time) => {
    const moved = mode !== scene.mode || !Cesium.Cartesian3.equals(eye, scene.camera.positionWC);
    if (room?.changed() || moved || !fixedLayer) {
      mode = scene.mode;
      Cesium.Cartesian3.clone(scene.camera.positionWC, eye);
      if (fixedLayer && stale) readAnchors(time);
      const pins = fixedLayer ? fixed : source.entities.values;
      const solid = mode === Cesium.SceneMode.SCENE3D, morphing = mode === Cesium.SceneMode.MORPHING;
      room?.clear();
      const show = (pin: Cesium.Entity, i: number) => {
        // Its height does not matter for the horizon, so a fixed pin behind it needs no position.
        const behind = fixedLayer && (morphing || (solid && !anchorAboveHorizon(eye, anchors, i * 4)));
        const position = behind ? undefined : pinPosition(pin, scene, time, scratch);
        const visible = !!position && (fixedLayer || pinVisible(scene, position)) && (!room || room.take(position));
        if (pin.show !== visible) pin.show = visible;
      };
      const id = room?.first();
      const first = id ? source.entities.getById(id) : undefined;
      const place = first ? pins.indexOf(first) : -1;
      if (first && place >= 0) show(first, place);
      pins.forEach((pin, i) => {
        if (i !== place && pin !== traveler && (pin.point || pin.label || pin.billboard)) show(pin, i);
      });
      // The legacy route is raised by 30 m. Avoid floating across a rooftop.
      if (route) route.show = mode !== Cesium.SceneMode.SCENE3D || scene.camera.positionCartographic.height >= 3000;
    }
    if (traveler) {
      const position = traveler.position?.getValue(time, scratch);
      traveler.show = (!route || route.show) && !!position && pinVisible(scene, position);
    }
    layout?.(time);
    return true;
  };
}

/** Pins closer together than this, in pixels, are drawn as one. */
const APART = 10;
/** Two pins in one square of this size are always too close, so a square holds one at the most. */
const SQUARE = APART / Math.SQRT2;

/**
 * Shows as many pins as the screen has room for: `first` before all others, then in their order.
 * The rest comes out as one goes closer. The edges of hundreds of pins in one town are drawn over
 * each other's middles, and all that was left of them was a black spot.
 */
export function pinRoom(scene: Cesium.Scene, first: () => string | null = () => null) {
  const moved = viewChanges(scene);
  const at = new Cesium.Cartesian2();
  let id: string | null | undefined;
  let width = 0, height = 0, columns = 0, rows = 0;
  let xs = new Float32Array(0), ys = xs;
  return {
    first,
    /** Whether the pins are at other places on the screen than the last time. */
    changed(): boolean {
      const { canvas } = scene;
      if (!moved() && id === first()) return false;
      id = first();
      if (width !== canvas.clientWidth || height !== canvas.clientHeight) {
        width = canvas.clientWidth;
        height = canvas.clientHeight;
        columns = Math.ceil(width / SQUARE);
        rows = Math.ceil(height / SQUARE);
        xs = new Float32Array(columns * rows);
        ys = new Float32Array(columns * rows);
      }
      return true;
    },
    /** Before all pins take a place again. */
    clear() { xs.fill(NaN); },
    /** Takes a place on the screen, unless another pin has it. Outside the screen there is always room. */
    take(position: Cesium.Cartesian3): boolean {
      if (!scene.cartesianToCanvasCoordinates(position, at)) return true;
      const { x, y } = at;
      if (!(x >= 0 && y >= 0 && x < width && y < height)) return true;
      const column = Math.floor(x / SQUARE), row = Math.floor(y / SQUARE);
      for (let j = Math.max(0, row - 2); j <= Math.min(rows - 1, row + 2); j += 1) {
        for (let i = Math.max(0, column - 2); i <= Math.min(columns - 1, column + 2); i += 1) {
          const k = j * columns + i;
          // An empty square is NaN, which is never closer than anything.
          if ((xs[k]! - x) ** 2 + (ys[k]! - y) ** 2 < APART ** 2) return false;
        }
      }
      xs[row * columns + column] = x;
      ys[row * columns + column] = y;
      return true;
    },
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
  const moved = viewChanges(scene);
  const world = new Cesium.Cartesian3();
  const anchor = new Cesium.Cartesian2(), screen = new Cesium.Cartesian2();
  const hits = labelOffsets.map(() => 0);
  let previous: Cesium.Entity | undefined;
  let halfWidth = 0;
  let measure: CanvasRenderingContext2D | null = null;
  return (time: Cesium.JulianDate) => {
    const changed = moved();
    const id = focusedId();
    const pin = id && source.entities.getById(`mem:${id}`);
    if (!pin || !pin.isShowing || !pin.label) { previous = undefined; return; }
    if (!changed && previous === pin) return;
    const { camera, canvas: { clientWidth: width, clientHeight: height } } = scene;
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
