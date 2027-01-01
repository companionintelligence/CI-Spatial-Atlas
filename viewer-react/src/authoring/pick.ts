import * as Cesium from 'cesium';
import { heightOf, splitLongLegs, type GeoPoint } from '@companion-atlas/story';
import { pinPosition } from '../renderers/pinVisibility.js';
import { VISIT_PREFIX } from '../renderers/visitsLayer.js';
import { parsePickedId, PIN_PREFIX } from './ids.js';

/**
 * Turning a pixel into a place on the planet.
 *
 * This is the single most consequential 30 lines in the drawing tools, because
 * all three of the obvious answers are wrong in a way that only shows up on
 * real data:
 *
 * **`camera.pickEllipsoid`** intersects the *smooth WGS84 ellipsoid*, ignoring
 * terrain entirely. On flat ground it is indistinguishable from the right
 * answer, which is exactly why it survives review. On a mountainside it is not:
 * looking obliquely at a 2,000 m ridge, the ellipsoid intersection is the point
 * *behind* the mountain that the ray would have reached had the mountain not
 * been there — kilometres away, and underground. Every vertex placed on
 * anything with relief lands in the rock.
 *
 * **`scene.pickPosition`** reads the depth buffer, so it returns whatever was
 * actually drawn — terrain, 3D Tiles, buildings, *and our own preview
 * geometry*. It is the only thing that can pick a Google Photorealistic
 * building roof, and it is also the thing that will happily snap a new vertex
 * onto the rubber-band line already under the cursor. It also needs a depth
 * texture (`scene.pickPositionSupported`), which is not guaranteed.
 *
 * **`globe.pick(ray)`** ray-casts against the *rendered terrain tiles*. It is
 * the right answer, with two caveats worth knowing: it only sees tiles that are
 * currently rendered, so it returns nothing when the globe is hidden (which is
 * exactly what the buildings layer does — `CesiumStoryViewer` sets
 * `globe.show = false` under Google's tiles), and it is accurate to the loaded
 * LOD rather than to the underlying terrain.
 *
 * So: globe first, depth buffer second (for the buildings case), ellipsoid
 * last, and `null` rather than a guess when the ray leaves the planet entirely.
 */

/** A pick that hit something. */
export interface PickedPoint {
  /** Degrees, with the terrain/surface elevation in `height`. */
  point: GeoPoint;
  /** Which strategy answered. */
  via: 'globe' | 'depth' | 'ellipsoid';
}

/** Reused across calls: `getPickRay` and `Cartographic.fromCartesian` both
 *  allocate otherwise, and this runs on every mouse move while drawing. */
const scratchRay = new Cesium.Ray();
const scratchCartesian = new Cesium.Cartesian3();
const scratchCarto = new Cesium.Cartographic();

/**
 * Pixel → `GeoPoint`, or `null` when the ray misses the globe.
 *
 * Returning `null` for a miss is load-bearing. Clicking the black sky is a
 * completely ordinary thing to do — the globe occupies maybe half the viewport
 * at story-opening zoom — and the alternative behaviours are both bad: an
 * ellipsoid pick with no intersection yields `undefined`, which becomes `NaN`
 * the moment it is read as a number, and a vertex at `{lon: NaN, lat: NaN}`
 * passes the schema's `z.number()` check (NaN *is* a number) and renders as a
 * shape that vanishes with no error anywhere.
 */
export function pickGlobePoint(
  viewer: Cesium.Viewer,
  windowPosition: Cesium.Cartesian2,
): PickedPoint | null {
  if (!viewer || viewer.isDestroyed()) return null;
  const scene = viewer.scene;
  /** The smooth ellipsoid, whose surface is at height 0. */
  const onEllipsoid = (): PickedPoint | null => {
    const p = toGeoPoint(viewer.camera.pickEllipsoid(windowPosition, scene.globe?.ellipsoid ?? Cesium.Ellipsoid.WGS84, scratchCartesian));
    return p && { point: { ...p, height: 0 }, via: 'ellipsoid' };
  };

  // Without terrain the globe IS the ellipsoid. Its tiles only come close: seen from far away they
  // are flat pieces kilometres below it, and a pin placed on one would lie underground.
  if (scene.globe?.show && viewer.terrainProvider instanceof Cesium.EllipsoidTerrainProvider) return onEllipsoid();

  // 1. Terrain, via the rendered tiles.
  if (scene.globe && scene.globe.show) {
    const ray = viewer.camera.getPickRay(windowPosition, scratchRay);
    if (ray) {
      const hit = scene.globe.pick(ray, scene, scratchCartesian);
      const p = toGeoPoint(hit);
      if (p) return { point: p, via: 'globe' };
    }
  }

  // 2. Whatever was actually rendered — 3D Tiles, buildings, a hidden globe's
  //    replacement surface. Only reachable when the depth texture exists.
  if (scene.pickPositionSupported) {
    const hit = scene.pickPosition(windowPosition, scratchCartesian);
    const p = toGeoPoint(hit);
    // `pickPosition` returns the far plane for an empty pixel, which decodes to
    // a point millions of kilometres up. Anything above the Kármán line by
    // three orders of magnitude did not come from a surface.
    if (p && p.height != null && p.height < 1_000_000) return { point: p, via: 'depth' };
  }

  // 3. The smooth ellipsoid. Wrong on relief, but it is the difference between
  //    "the tool works over the ocean and before terrain loads" and "the tool
  //    does nothing and says nothing".
  return onEllipsoid();
}

/** Cartesian3 → degrees, rejecting anything non-finite. */
export function toGeoPoint(cartesian: Cesium.Cartesian3 | undefined): GeoPoint | null {
  if (!cartesian) return null;
  // Cesium returns the zero vector for some degenerate picks rather than
  // `undefined`, and `Cartographic.fromCartesian` returns undefined for it.
  const carto = Cesium.Cartographic.fromCartesian(cartesian, undefined, scratchCarto);
  if (!carto) return null;
  const lon = Cesium.Math.toDegrees(carto.longitude);
  const lat = Cesium.Math.toDegrees(carto.latitude);
  const height = carto.height;
  if (!Number.isFinite(lon) || !Number.isFinite(lat) || !Number.isFinite(height)) return null;
  // A fresh object every time: the scratch Cartographic is reused, and handing
  // out a view onto it would give every vertex in the path the same position.
  return { lon, lat, height };
}

/** `GeoPoint` → `Cartesian3`, with an optional lift so a preview line is not
 *  swallowed by the terrain it is being drawn on. */
export function toCartesian(p: GeoPoint, liftMeters = 0): Cesium.Cartesian3 {
  return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, heightOf(p) + liftMeters);
}

/** A whole path → the `Cartesian3[]` Cesium graphics want. There can be more of them than points: see `splitLongLegs`. */
export function toCartesians(path: readonly GeoPoint[], liftMeters = 0): Cesium.Cartesian3[] {
  return splitLongLegs(path).map((p) => toCartesian(p, liftMeters));
}

/** The layers whose pins can be pressed. */
const PIN_LAYERS = new Set(['atlas-memories', 'atlas-places', 'atlas-pins', 'atlas-authoring']);
/** How far from a pin a finger still means it, in pixels: half the size that a target for fingers should have. */
const FINGER = 22;
/** The maps whose last press came from a finger. */
const fingers = new WeakSet<HTMLCanvasElement>();
const scratchPixel = new Cesium.Cartesian2();

/** Remembers what the map is pressed with, which Cesium's own click does not tell. */
export function notePointer(canvas: HTMLCanvasElement, { pointerType }: Pick<PointerEvent, 'pointerType'>): void {
  if (pointerType === 'touch') fingers.add(canvas);
  else fingers.delete(canvas);
}

/** How many things a press looks through, past Timeline visits, for one that opens. */
const LOOK_THROUGH = 8;

const entityOf = (picked: unknown): Cesium.Entity | null => (picked as { id?: Cesium.Entity } | undefined)?.id ?? null;
const isVisit = (entity: Cesium.Entity | null): boolean => typeof entity?.id === 'string' && entity.id.startsWith(VISIT_PREFIX);

/**
 * What is drawn at a place on the screen, or closest to it in a square of that size. A Timeline visit
 * opens nothing. Its ring is see-through, so Cesium draws it after the pins and it is on top where it
 * shares a spot with a photo. The press then goes on to what lies under it.
 */
export function drawnAt({ scene }: Cesium.Viewer, at: Cesium.Cartesian2, size?: number): Cesium.Entity | null {
  const top = entityOf(scene.pick(at, size, size));
  if (!isVisit(top)) return top;
  for (const picked of scene.drillPick(at, LOOK_THROUGH, size, size)) {
    const entity = entityOf(picked);
    if (entity && !isVisit(entity)) return entity;
  }
  return null;
}

const kindOf = (entity: Cesium.Entity) => (typeof entity.id === 'string' ? parsePickedId(entity.id)?.kind : undefined);

function isPin(entity: Cesium.Entity): boolean {
  if (typeof entity.id !== 'string' || !entity.position) return false;
  const kind = kindOf(entity);
  return kind === 'item' || kind === 'memory' || kind === 'place' || entity.id.startsWith(PIN_PREFIX);
}

/** The handles of a chosen shape have a press of their own. */
const isHandle = (entity: Cesium.Entity) => kindOf(entity) === 'vertex' || kindOf(entity) === 'move';

/** Where on the screen a pin or a handle is drawn. */
export function screenPlace(viewer: Cesium.Viewer, entity: Cesium.Entity, result: Cesium.Cartesian2): Cesium.Cartesian2 | undefined {
  const position = pinPosition(entity, viewer.scene, viewer.clock.currentTime, scratchCartesian);
  return position && viewer.scene.cartesianToCanvasCoordinates(position, result);
}

/** The closest of the pins, or of anything else that has one place, that a finger can mean. */
function nextTo(viewer: Cesium.Viewer, at: Cesium.Cartesian2, wanted: (entity: Cesium.Entity) => boolean): Cesium.Entity | null {
  const { dataSources } = viewer;
  let nearest: Cesium.Entity | null = null;
  let least = FINGER * FINGER;
  for (let i = 0; i < dataSources.length; i += 1) {
    const source = dataSources.get(i);
    if (!PIN_LAYERS.has(source.name)) continue;
    for (const pin of source.entities.values) {
      if (!pin.isShowing || !(pin.point || pin.billboard) || !wanted(pin)) continue;
      const spot = screenPlace(viewer, pin, scratchPixel);
      if (!spot) continue;
      const away = (spot.x - at.x) ** 2 + (spot.y - at.y) ** 2;
      if (away > least) continue;
      least = away;
      nearest = pin;
    }
  }
  return nearest;
}

/**
 * What a press on the map means: what lies under it or, for a finger, what is next to it. A pin is a few
 * pixels wide and under the fingertip, and a line is thinner still. Everything that answers a press asks
 * here, so that no two of them take the same press for different things.
 */
export function pressedEntity(viewer: Cesium.Viewer, at: Cesium.Cartesian2): Cesium.Entity | null {
  if (!viewer || viewer.isDestroyed()) return null;
  const { canvas, drawingBufferWidth } = viewer.scene;
  const hit = drawnAt(viewer, at);
  if (!fingers.has(canvas)) return hit;
  if (hit && (isPin(hit) || (kindOf(hit) ?? 'item') !== 'item')) return hit;
  // Cesium counts the pixels of its picture, and on a phone those are finer than ours.
  const reach = Math.round(FINGER * drawingBufferWidth / canvas.clientWidth);
  return nextTo(viewer, at, (entity) => isPin(entity) || isHandle(entity)) ?? hit ?? drawnAt(viewer, at, 2 * reach + 1);
}

/**
 * The world position an entity is actually anchored at, read off the entity
 * itself rather than off wherever the click ray happens to meet the terrain
 * underneath it.
 *
 * Built for "click points" measuring (`authoring/measure.ts`): a pin's own
 * position is exact, and a `pickGlobePoint` at the same pixel is not — it is
 * the terrain a few pixels away, off by however much the pin's own
 * screen-space offset and the slope combine to add. `null` for a miss, and for
 * a hit with no single position (a line or a polygon has a path, not a point)
 * — "click points" is about pins, not shapes.
 */
export function pickEntityPosition(viewer: Cesium.Viewer, windowPosition: Cesium.Cartesian2): GeoPoint | null {
  if (!viewer || viewer.isDestroyed()) return null;
  const { scene, clock } = viewer;
  const hit = drawnAt(viewer, windowPosition);
  const pin = hit?.position || !fingers.has(scene.canvas) ? hit : nextTo(viewer, windowPosition, isPin);
  return toGeoPoint((pin && pinPosition(pin, scene, clock.currentTime, scratchCartesian)) ?? undefined);
}
