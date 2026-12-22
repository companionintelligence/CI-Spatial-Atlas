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

/** Metres between two points that are not far apart. */
export function metresBetween(a: GeoPoint, b: GeoPoint): number {
  const lon = Math.abs(a.lon - b.lon);
  const across = Math.min(lon, 360 - lon) * Math.cos((a.lat + b.lat) * Math.PI / 360);
  return Math.hypot(a.lat - b.lat, across) * 111_320;
}

/** Did the author actually supply elevations, or is this a 2D import? */
export function hasHeights(path: readonly GeoPoint[]): boolean {
  return path.some((p) => p.height != null && p.height !== 0);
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

/** Whether a track or a line is drawn on the ground, whatever heights its points have. */
export function liesOnGround(item: Extract<Item, { type: 'track' | 'line' }>): boolean {
  if (item.type === 'track') return !isFlight(item.path);
  return item.clampToGround ?? !hasHeights(item.positions);
}

/** Whether a pin has to be put on the ground. Without a height it is there already, and a plane's place is not. */
export const standsOnGround = (p: GeoPoint): boolean => !!p.height && p.height <= ABOVE_EVERYTHING;

/** For a line from a file that says nothing about its heights: they are elevations, unless it is an air route. */
export function groundLine(positions: GeoPath): { clampToGround?: true } {
  if (!hasHeights(positions) || positions.some((p) => (p.height ?? 0) > ABOVE_EVERYTHING)) return {};
  return { clampToGround: true };
}
