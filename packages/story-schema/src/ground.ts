/**
 * What lies on the ground, and what flies.
 *
 * A recording's heights are elevations above the sea. Atlas often shows a globe
 * without mountains, and there a walk at 2,500 m would hang 2,500 m above the
 * map, far from its own waypoints. So walks, rides and drives are drawn on the
 * ground, and only a flight keeps its height.
 */
import type { GeoPath, GeoPoint, Item, TrackSample } from './schema.js';

/** Metres per second. Slower than any airliner, faster than most trains. */
const FLYING_SPEED = 60;
/** Higher than any road or summit, in metres. */
const ABOVE_EVERYTHING = 9_000;
/** Metres: under the deepest sea, and beyond the farthest satellite. */
const LOWEST = -12_000;
const HIGHEST = 50_000_000;

/**
 * The height to draw a point at. Programs write numbers such as -99999999 or 1e99 where they know none,
 * and a line to such a place is more than Cesium can draw.
 */
export function heightOf({ height }: GeoPoint): number {
  return height && height > LOWEST && height < HIGHEST ? height : 0;
}

/** Metres between two points that are not far apart. */
export function metresBetween(a: GeoPoint, b: GeoPoint): number {
  const lon = Math.abs(a.lon - b.lon);
  const across = Math.min(lon, 360 - lon) * Math.cos((a.lat + b.lat) * Math.PI / 360);
  return Math.hypot(a.lat - b.lat, across) * 111_320;
}

/** Did the author actually supply elevations, or is this a 2D import? */
export function hasHeights(path: readonly GeoPoint[]): boolean {
  return path.some((p) => heightOf(p) !== 0);
}

const RAD = Math.PI / 180;
const direction = (lat: number, lon: number) =>
  [Math.cos(lat * RAD) * Math.cos(lon * RAD), Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD)] as const;

/** Halfway along the shortest way between two places. */
export function halfway(a: GeoPoint, b: GeoPoint): GeoPoint {
  const [ax, ay, az] = direction(a.lat, a.lon);
  const [bx, by, bz] = direction(b.lat, b.lon);
  let x = ax + bx, y = ay + by, z = az + bz;
  // Between exact opposites every way is as short. This one starts to the north.
  if (Math.hypot(x, y, z) < 1e-9) [x, y, z] = direction(a.lat + 90, a.lon);
  return {
    lat: Math.atan2(z, Math.hypot(x, y)) / RAD,
    lon: Math.atan2(y, x) / RAD,
    height: (heightOf(a) + heightOf(b)) / 2,
  };
}

/** Whether two places are more than so many degrees apart, as seen from the middle of the Earth. */
export function fartherThan(degrees: number, a: GeoPoint, b: GeoPoint): boolean {
  if (Math.abs(a.lat - b.lat) + Math.abs(a.lon - b.lon) < degrees) return false;
  return Math.sin(a.lat * RAD) * Math.sin(b.lat * RAD)
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((a.lon - b.lon) * RAD) < Math.cos(degrees * RAD);
}

/**
 * The way to give to Cesium for a line: the same one, with a point in the middle of every leg that is
 * longer than a quarter of the Earth.
 *
 * Cesium looks for the shortest way between two points in a loop that never ends when they are nearly
 * opposite each other, such as Spain and New Zealand. Whatever is drawn next then waits forever.
 */
export function splitLongLegs(path: readonly GeoPoint[]): GeoPoint[] {
  return path.flatMap((point, i) =>
    (i > 0 && fartherThan(90, path[i - 1]!, point) ? [halfway(path[i - 1]!, point), point] : [point]));
}

/**
 * The same way with only the points that it needs: what it leaves out lies less than so many metres beside it.
 *
 * Between two points it keeps the one that is farthest from the straight line, and then looks at both halves.
 * With a corner at every point that takes the square of their number, so a long way is done in parts.
 */
export function simplified<P extends GeoPoint>(path: readonly P[], metres: number): P[] {
  const places = path.map((p) => {
    const [x, y, z] = direction(p.lat, p.lon);
    const radius = 6_371_000 + heightOf(p);
    return { x: x * radius, y: y * radius, z: z * radius };
  });
  const kept = new Uint8Array(path.length);
  kept[0] = 1;
  const look = (from: number, to: number): void => {
    const start = places[from]!;
    const x = places[to]!.x - start.x, y = places[to]!.y - start.y, z = places[to]!.z - start.z;
    const whole = x * x + y * y + z * z || 1;
    let far = metres * metres;
    let corner = 0;
    for (let i = from + 1; i < to; i += 1) {
      const dx = places[i]!.x - start.x, dy = places[i]!.y - start.y, dz = places[i]!.z - start.z;
      const along = Math.max(0, Math.min(1, (dx * x + dy * y + dz * z) / whole));
      const off = (dx - along * x) ** 2 + (dy - along * y) ** 2 + (dz - along * z) ** 2;
      if (off > far) { far = off; corner = i; }
    }
    if (corner) { look(from, corner); look(corner, to); } else kept[to] = 1;
  };
  const last = path.length - 1;
  for (let i = 0; i < last; i += 200) look(i, Math.min(i + 200, last));
  return path.filter((_, i) => kept[i]);
}

/** Most of the time was spent at the speed of an aircraft. A few wild samples in a walk don't count. */
function isFlight(path: readonly TrackSample[]): boolean {
  let all = 0;
  let fast = 0;
  for (let i = 1; i < path.length; i += 1) {
    const seconds = (Date.parse(path[i]!.time) - Date.parse(path[i - 1]!.time)) / 1000;
    if (!(seconds > 0)) continue;
    all += seconds;
    if (metresBetween(path[i - 1]!, path[i]!) / seconds > FLYING_SPEED) fast += seconds;
  }
  return fast > all / 2;
}

/** Whether a track, a line or an area is drawn on the ground, whatever heights its points have. */
export function liesOnGround(item: Extract<Item, { type: 'track' | 'line' | 'polygon' }>): boolean {
  if (item.type === 'track') return !isFlight(item.path);
  return item.clampToGround ?? !hasHeights(item.positions);
}

/** Whether a pin has to be put on the ground. Without a height it is there already, and a plane's place is not. */
export const standsOnGround = (p: GeoPoint): boolean => heightOf(p) !== 0 && heightOf(p) <= ABOVE_EVERYTHING;

/** For a line from a file that says nothing about its heights: they are elevations, unless it is an air route. */
export function groundLine(positions: GeoPath): { clampToGround?: true } {
  if (!hasHeights(positions) || positions.some((p) => heightOf(p) > ABOVE_EVERYTHING)) return {};
  return { clampToGround: true };
}
