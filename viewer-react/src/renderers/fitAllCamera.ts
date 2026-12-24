import * as Cesium from 'cesium';
import { cardWidth, type Box } from '../ui/cardPlace.js';
import { boxesOver, freeRooms } from '../ui/mapRooms.js';

/** The nearest that a fit goes, in metres: one place and what is around it, or as far as the open
 * satellite map has to be from a wide screen to be clear. At a start no map is there yet to ask. */
const nearest = ({ clientWidth, clientHeight }: HTMLCanvasElement) =>
  Math.max(12_000, 6.4 * Math.max(clientWidth, clientHeight));

/** From a place to the bars above and below it, in pixels: its pin with some air. */
const MARGIN = 28;

/** Project the limb of the ellipsoid into the actual perspective frustum.
 * The angular radius of the visible disc is asin(radius / cameraDistance).
 * Fitting a sphere around just the pins can crop most of a continent, or
 * tilt the southern half of Earth underneath the transport controls. */
export function overviewDistance(radius: number, fovy: number, aspect: number): number {
  const halfSpan = Math.tan(fovy / 2) * Math.min(0.72, 0.84 * aspect);
  return radius * Math.hypot(1, 1 / halfSpan);
}

/** A place, seen from the middle of a view: to the right, up, and farther away. */
interface Spot { x: number; y: number; z: number }

/**
 * The nearest view that has every spot in a room which no bar covers. A window shows `tanX` and `tanY`
 * to each side of its middle, for each metre of the distance. The view moves to the right and up by
 * anything between the two numbers of `x` and `y`.
 */
function fitSpots(
  spots: readonly Spot[], canvas: HTMLCanvasElement, over: readonly Box[], tanX: number, tanY: number, least: number, most = Infinity,
) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const axis = (along: 'x' | 'y', from: number, to: number, tan: number) => {
    // A spot at c is inside from `range` away when from <= (c - move) / ((range + z) * tan) <= to.
    let low = Infinity, high = -Infinity;
    for (const spot of spots) {
      low = Math.min(low, spot[along] - from * tan * spot.z);
      high = Math.max(high, spot[along] - to * tan * spot.z);
    }
    return {
      range: (high - low) / ((to - from) * tan),
      move: (range: number): [number, number] => [high - to * tan * range, low - from * tan * range],
    };
  };
  // At the sides, the photo card of a place needs a little more than half of its width.
  const side = cardWidth(width, height) / 2 + 2;
  const whole: Box = { left: 0, right: width, top: 0, bottom: height };
  const rooms = freeRooms(width, height, over, 4 * MARGIN);
  const views = (rooms.length ? rooms : [whole]).map((room) => {
    // From -1 at the left and at the bottom of the window to 1.
    const x = axis('x', 2 * (room.left + side) / width - 1, 2 * (room.right - side) / width - 1, tanX);
    const y = axis('y', 1 - 2 * (room.bottom - MARGIN) / height, 1 - 2 * (room.top + MARGIN) / height, tanY);
    const range = Math.min(most, Math.max(least, x.range, y.range));
    const aside = Math.hypot((room.left + room.right) / width - 1, (room.top + room.bottom) / height - 1);
    return { range, x: x.move(range), y: y.move(range), aside };
  });
  // Where two rooms are as good, the one nearer to the middle of the window.
  return views.reduce((best, view) =>
    view.range < best.range * 0.999 || (view.range < best.range * 1.001 && view.aside < best.aside) ? view : best);
}

const middle = ([from, to]: [number, number]) => (from + to) / 2;

const STRAIGHT_DOWN = { heading: 0, pitch: -Math.PI / 2, roll: 0 };

const lens = (camera: Cesium.Camera, { clientWidth, clientHeight }: HTMLCanvasElement) => {
  const { fovy = Math.PI / 3, aspectRatio = clientWidth / Math.max(1, clientHeight) } =
    camera.frustum as Partial<Cesium.PerspectiveFrustum>;
  return { fovy, aspectRatio };
};

/** How high the time bar and the map credit stood at the last fit, in pixels. */
const fittedAbove = new WeakMap<Cesium.Viewer, number>();

function barHeight(app: HTMLElement | null | undefined): number {
  const pixels = (name: string) => parseFloat(app?.style.getPropertyValue(name) ?? '') || 0;
  return pixels('--atlas-credit-height') + pixels('--atlas-deck-height');
}

/**
 * Tells when the bars have grown since the last fit, for instance with a longer map credit, and may
 * now cover the lowest places. Bars that shrink are no reason for a new fit: a view and the credit of
 * its map could otherwise chase each other.
 */
export function watchBars(viewer: Cesium.Viewer, onHigher: () => void): (() => void) | undefined {
  const app = viewer.canvas.closest<HTMLElement>('.atlas-app');
  if (!app) return undefined;
  const observer = new MutationObserver(() => {
    if (viewer.isDestroyed() || viewer.scene.mode === Cesium.SceneMode.MORPHING) return;
    if (barHeight(app) > (fittedAbove.get(viewer) ?? Infinity)) onHigher();
  });
  observer.observe(app, { attributes: true, attributeFilter: ['style'] });
  return () => observer.disconnect();
}

/** Where a fit takes the camera. */
type Flight = Parameters<Cesium.Camera['flyTo']>[0];

/** The flat map, and the flat map with height. */
function overFlatMap(
  { camera, scene }: Cesium.Viewer, positions: readonly Cesium.Cartesian3[], over: readonly Box[],
): Flight {
  const { canvas, mapProjection, globe: { ellipsoid } } = scene;
  const level = scene.mode === Cesium.SceneMode.SCENE2D;
  // The flat map goes on past the date line, and the one with height ends there.
  const west = level ? Cesium.Rectangle.fromCartesianArray([...positions], ellipsoid).west : -Math.PI;
  const spots = positions.map((position): Spot => {
    const place = Cesium.Cartographic.fromCartesian(position, ellipsoid);
    if (place.longitude < west - 1e-9) place.longitude += Cesium.Math.TWO_PI;
    const { x, y } = mapProjection.project(place);
    return { x, y, z: 0 };
  });
  const { x: edge } = mapProjection.project(new Cesium.Cartographic(Math.PI, 0));
  const { y: pole } = mapProjection.project(new Cesium.Cartographic(0, Cesium.Math.PI_OVER_TWO));
  // Here the distance is half of the width that the window shows, and never more than the whole map.
  const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
  const least = 0.6 * nearest(canvas) * Math.max(1, aspect);
  const { range: half, x, y } = fitSpots(spots, canvas, over, 1, 1 / aspect, least, edge);
  // A window may show more than there is of the map. Then the middle of the map belongs in its middle, or
  // as near to it as the places allow. Otherwise a large empty strip lies on one side.
  const { clamp } = Cesium.Math;
  const near = (move: [number, number], end: number, shown: number) => {
    const beyond = Math.max(0, end - shown);
    return clamp(clamp(middle(move), -beyond, beyond), Math.min(...move), Math.max(...move));
  };
  const east = level ? middle(x) : near(x, edge, half);
  // Beyond a pole, the camera would be over the other side of the Earth.
  const north = clamp(near(y, pole, half / aspect), -pole, pole);
  const centre = mapProjection.unproject(new Cesium.Cartesian3(east, north, 0));
  const { fovy, aspectRatio } = lens(camera, canvas);
  return {
    destination: Cesium.Cartesian3.fromRadians(Cesium.Math.negativePiToPi(centre.longitude), centre.latitude,
      level ? 2 * half : half / (Math.tan(fovy / 2) * aspectRatio), ellipsoid),
  };
}

/** What a whole globe shows of a place: all of it up to 45 degrees from the middle, and nothing at its edge. */
const IN_SIGHT = Math.cos(Cesium.Math.toRadians(45)), AT_EDGE = Math.cos(Cesium.Math.toRadians(65));

/**
 * The side of the globe that has `here` well in sight, and with it as many of the other places as can be. North is
 * up and the equator never far, as people know a globe. The middle of all places can be an empty ocean at night.
 */
function bestSide(positions: readonly Cesium.Cartesian3[], here: Cesium.Cartesian3): Cesium.Cartesian3 {
  const { dot, normalize } = Cesium.Cartesian3;
  // Places close together count once. A hundred photos of one town must not hide ten other towns.
  const areas = new Map<string, Cesium.Cartesian3>();
  for (const position of positions) {
    const { x, y, z } = normalize(position, new Cesium.Cartesian3());
    areas.set([x, y, z].map((side) => Math.round(side * 16)).join(), new Cesium.Cartesian3(x, y, z));
  }
  const stop = normalize(here, new Cesium.Cartesian3());
  let best = stop, most = -Infinity;
  for (let lat = -30; lat <= 30; lat += 10) {
    for (let turn = -50; turn <= 50; turn += 5) {
      const up = Cesium.Math.toRadians(lat), east = Math.atan2(stop.y, stop.x) + Cesium.Math.toRadians(turn);
      const way = new Cesium.Cartesian3(Math.cos(up) * Math.cos(east), Math.cos(up) * Math.sin(east), Math.sin(up));
      const shown = (place: Cesium.Cartesian3) => Cesium.Math.clamp((dot(way, place) - AT_EDGE) / (IN_SIGHT - AT_EDGE), 0, 1);
      // Where nothing more can be shown, `here` stays as near to the middle as it can.
      let sum = 1000 * shown(stop) + dot(way, stop) / 1000;
      for (const area of areas.values()) sum += shown(area);
      if (sum > most) [best, most] = [way, sum];
    }
  }
  return best;
}

/** A whole side of the globe, for places all over the world. */
function overWorld(
  { camera, scene }: Cesium.Viewer, positions: readonly Cesium.Cartesian3[], sphere: Cesium.BoundingSphere,
  here: Cesium.Cartesian3 | undefined,
): Flight {
  const { dot, magnitude, multiplyByScalar, normalize } = Cesium.Cartesian3;
  const radius = scene.globe.ellipsoid.maximumRadius;
  const { fovy, aspectRatio } = lens(camera, scene.canvas);
  const distance = overviewDistance(radius, fovy, aspectRatio);
  // For a nearly symmetric round-the-world trip the sphere centre can be
  // at Earth's origin, which has no longitude. Use the first stop then.
  const target = magnitude(sphere.center) < radius * 0.01 ? positions[0]! : sphere.center;
  let way = normalize(target, new Cesium.Cartesian3());
  // The middle of two continents shows both. A side has to be chosen only where a place would lie behind the
  // horizon, or less than about two degrees before it.
  const edge = radius / distance + 0.035;
  if (here && positions.some((place) => dot(place, way) < magnitude(place) * edge)) way = bestSide(positions, here);
  return {
    destination: multiplyByScalar(way, distance, new Cesium.Cartesian3()),
    orientation: STRAIGHT_DOWN,
    easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
  };
}

/** A part of the globe. The view looks north: straight down on an upright screen, and at an angle on a wide one. */
function overRegion(
  { camera, scene }: Cesium.Viewer, positions: readonly Cesium.Cartesian3[], centre: Cesium.Cartesian3, over: readonly Box[],
): Flight {
  const { canvas, globe: { ellipsoid } } = scene;
  const { add, distance, dot, multiplyByScalar, subtract } = Cesium.Cartesian3;
  const { fovy, aspectRatio } = lens(camera, canvas);
  const tanY = Math.tan(fovy / 2);
  const step = (from: Cesium.Cartesian3, way: Cesium.Cartesian3, metres: number) =>
    add(from, multiplyByScalar(way, metres, new Cesium.Cartesian3()), new Cesium.Cartesian3());

  /** The fit for somebody who looks `down` from the horizon, over a point. */
  const lookOver = (point: Cesium.Cartesian3, down: number) => {
    const axes = Cesium.Matrix4.getMatrix3(
      Cesium.Transforms.eastNorthUpToFixedFrame(point, ellipsoid), new Cesium.Matrix3());
    const way = (east: number, north: number, up: number) =>
      Cesium.Matrix3.multiplyByVector(axes, new Cesium.Cartesian3(east, north, up), new Cesium.Cartesian3());
    const right = way(1, 0, 0);
    const top = way(0, Math.sin(down), Math.cos(down));
    const forward = way(0, Math.cos(down), -Math.sin(down));
    const spots = positions.map((position): Spot => {
      const from = subtract(position, point, new Cesium.Cartesian3());
      return { x: dot(from, right), y: dot(from, top), z: dot(from, forward) };
    });
    const { range, x, y } = fitSpots(spots, canvas, over, tanY * aspectRatio, tanY, nearest(canvas));
    // The middle of the view, and the camera before it.
    const seen = step(step(point, right, middle(x)), top, middle(y));
    return { seen, eye: step(seen, forward, -range), top, forward };
  };

  const inSight = (eye: Cesium.Cartesian3) => positions.every((place) => dot(place, eye) > dot(place, place));

  if (canvas.clientHeight > canvas.clientWidth) {
    // To look straight down, the camera has to be exactly over the middle of its view: near the vertical,
    // Cesium keeps how far a direction leans, but not to which side. On a round Earth every step aside
    // turns the vertical as well, so come nearer to that point a few times.
    let point = centre, aside = 0;
    for (let round = 0; round < 8; round += 1) {
      const next = ellipsoid.scaleToGeodeticSurface(lookOver(point, Math.PI / 2).seen) ?? point;
      aside = distance(point, next);
      point = next;
    }
    const { eye } = lookOver(point, Math.PI / 2);
    // Near a pole every step turns the view too, and that can go round in circles.
    if (aside < 100_000 && inSight(eye)) return { destination: eye, orientation: STRAIGHT_DOWN };
  }
  // The lower the view, the sooner the far one of two continents lies over the horizon.
  for (let down = 60; ; down += 5) {
    const { eye, forward, top } = lookOver(centre, Cesium.Math.toRadians(down));
    if (down === 85 || inSight(eye)) return { destination: eye, orientation: { direction: forward, up: top } };
  }
}

/** What a fit shows, and which side a globe faces when the places lie all around it. */
export interface WholeMap { places: Cesium.Cartesian3[]; here?: Cesium.Cartesian3 }

/** Fit the same located story in each projection, between the bars and beside the title. A 3D bounding
 * sphere is a poor 2D camera destination: Cesium interprets its offset in Earth-fixed coordinates,
 * leaving a planar map skewed or partly outside the viewport. */
export function fitAllCamera(
  viewer: Cesium.Viewer, { places: positions, here }: WholeMap, reduceMotion: boolean, over?: readonly Box[],
): void {
  if (positions.length === 0 || viewer.isDestroyed()) return;
  // On first mount Cesium may still have the aspect of its zero-sized host.
  // Read the current drawing buffer before fitting, including on rotation.
  viewer.resize?.();
  const { camera, scene } = viewer;
  camera.cancelFlight();
  // A fit requested during a projection animation belongs to the destination
  // projection. Completing it now also avoids a later morph callback replacing
  // the reader's fit with the old, single-place view.
  if (scene.mode === Cesium.SceneMode.MORPHING) scene.completeMorph();
  const boxes = over ?? boxesOver(scene.canvas);
  fittedAbove.set(viewer, barHeight(scene.canvas.closest?.<HTMLElement>('.atlas-app')));

  let flight: Flight;
  if (scene.mode !== Cesium.SceneMode.SCENE3D) flight = overFlatMap(viewer, positions, boxes);
  else {
    const sphere = Cesium.BoundingSphere.fromPoints(positions);
    flight = sphere.radius >= scene.globe.ellipsoid.maximumRadius * 0.65
      ? overWorld(viewer, positions, sphere, here)
      : overRegion(viewer, positions, sphere.center, boxes);
  }
  void camera.flyTo({ ...flight, duration: reduceMotion ? 0 : 1.6 });
  scene.requestRender();
}
