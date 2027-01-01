/** Located Story lines that the immersive globe can draw in player space. */
import { liesOnGround, storyEntities, type Story } from '@companion-atlas/story';
import { EARTH_RADIUS_M } from './worldTransform.js';
import type { AtlasMemory } from '../../model/atlasModel.js';
import { travelLegs, type TravelLeg } from '../../story/travel.js';
import { canTrace, isScrapbook, travelLabel } from '../../story/travelDisplay.js';
import { lineBetween, wayThrough, type Stop } from '../../story/routeLines.js';

export interface PathPoint { lat: number; lon: number; height?: number }
export interface StoryPath {
  id: string;
  title: string;
  color: string;
  points: PathPoint[];
  closed: boolean;
  width: number;
  /** A dotted straight-line connection between memories, not a recorded GPS track. */
  inferred?: boolean;
}

const MAX_SEGMENTS = 6000;
const MAX_POINTS_PER_PATH = 2048;
const HEX = /^#[0-9a-f]{3,8}$/i;

function sampled(points: readonly PathPoint[], most = MAX_POINTS_PER_PATH): PathPoint[] {
  if (points.length <= most) return [...points];
  const step = Math.ceil((points.length - 1) / (most - 1));
  const result = points.filter((_, i) => i % step === 0);
  if (result.at(-1) !== points.at(-1)) result.push(points.at(-1)!);
  return result;
}

/** Recorded and drawn paths always take priority. Only the display layer
 * requests inferred connections. Route controls use actual geometry. */
export function storyPaths(story: Story, fallbackMemories?: readonly AtlasMemory[], legs?: TravelLeg[]): StoryPath[] {
  const result: StoryPath[] = [];
  let segments = 0;
  const entities = storyEntities(story);
  // The recorded ways of a journey's legs share half of what can be drawn. A way left out for want of
  // room would leave its leg with no line at all, because the links below skip every leg that has one.
  const ways = legs?.some((leg) => leg.path) ? entities.filter((item) => item.type === 'track').length : 0;
  const wayPoints = ways ? Math.max(2, Math.min(MAX_POINTS_PER_PATH, Math.floor(MAX_SEGMENTS / 2 / ways) + 1)) : MAX_POINTS_PER_PATH;
  const add = (id: string, title: string | undefined, color: string | undefined, raw: readonly PathPoint[], closed: boolean, width = 2, onGround = false, most = MAX_POINTS_PER_PATH) => {
    if (raw.length < 2 || segments >= MAX_SEGMENTS) return;
    const points = onGround ? sampled(raw, most).map(({ lat, lon }) => ({ lat, lon })) : sampled(raw, most);
    const needed = points.length - 1 + Number(closed);
    if (segments + needed > MAX_SEGMENTS) return;
    result.push({ id, title: title || 'Imported route', color: color && HEX.test(color) ? color : '#e8f2f4', points, closed, width });
    segments += needed;
  };

  for (const item of entities) {
    if (item.type === 'track') add(item.id, item.title, item.color, item.path, false, 3, liesOnGround(item), wayPoints);
    if (item.type === 'line') add(item.id, item.title, item.color, item.positions, false, item.width ?? 2, liesOnGround(item));
    if (item.type === 'polygon') {
      if ((item.outlineWidth ?? 2) > 0) {
        add(item.id, item.title, item.outlineColor, item.positions, true, item.outlineWidth ?? 2, item.clampToGround);
        item.holes?.forEach((ring, i) => add(`${item.id}:hole:${i}`, item.title, item.outlineColor, ring, true, item.outlineWidth ?? 2, item.clampToGround));
      }
    }
  }
  if (!result.length && fallbackMemories) return journeyLinks(fallbackMemories, !!legs || isScrapbook(story), legs);
  // A journey whose tracks are the recorded ways of some legs links the others as before.
  if (fallbackMemories && legs?.some((leg) => leg.path)) {
    result.push(...journeyLinks(fallbackMemories, true, legs.filter((leg) => !leg.path), MAX_SEGMENTS - segments));
  }
  return result;
}

/** A route's spherical centre; degree averaging puts date-line routes in the wrong ocean. */
export function pathCentre(paths: readonly StoryPath[]): { lat: number; lon: number } | null {
  let x = 0, y = 0, z = 0, count = 0;
  for (const path of paths) for (const p of path.points) {
    const lat = p.lat * Math.PI / 180;
    const lon = p.lon * Math.PI / 180;
    x += Math.cos(lat) * Math.cos(lon);
    y += Math.cos(lat) * Math.sin(lon);
    z += Math.sin(lat);
    count++;
  }
  return count ? { lat: Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI, lon: Math.atan2(y, x) * 180 / Math.PI } : null;
}

/** Planet radius that puts a path's extent into a reachable local Earth view. */
export function pathViewRadius(paths: readonly StoryPath[], centre: { lat: number; lon: number }): number {
  const lat0 = centre.lat * Math.PI / 180;
  const lon0 = centre.lon * Math.PI / 180;
  let spread = 0;
  for (const path of paths) for (const point of path.points) {
    const lat = point.lat * Math.PI / 180;
    const lon = point.lon * Math.PI / 180;
    const cosine = Math.sin(lat0) * Math.sin(lat) + Math.cos(lat0) * Math.cos(lat) * Math.cos(lon - lon0);
    spread = Math.max(spread, EARTH_RADIUS_M * Math.acos(Math.max(-1, Math.min(1, cosine))));
  }
  // A half-metre footprint fits a walking route without sending the viewer
  // inside terrain. The cap also avoids an enormous planet for a short line.
  return Math.max(2, Math.min(2_000, EARTH_RADIUS_M * 0.35 / Math.max(100, spread)));
}

/** Keep each surviving pair independent. Filtering individual stops first
 * would join both sides of a missing or explicitly hidden connection. */
function* connections(memories: readonly AtlasMemory[], scrapbook: boolean, legs?: TravelLeg[]):
  Generator<{ from: AtlasMemory; to: AtlasMemory; leg?: TravelLeg }> {
  if (scrapbook) {
    for (const leg of legs ?? travelLegs(memories)) {
      if (canTrace(leg)) yield { from: leg.from, to: leg.to, leg };
    }
    return;
  }
  const places = wayThrough(memories.filter((m): m is AtlasMemory & Stop => m.lat != null && m.lon != null));
  const line = lineBetween(places);
  // From the newest one back, so that a way taken often is there for its last time.
  const ways = [];
  for (let i = places.length - 1; i > 0; i--) {
    const way = line(places[i - 1]!, places[i]!);
    if (way) ways.push({ from: way[0], to: way[1] });
  }
  yield* ways.reverse();
}

/** Ground-level ends for nearby paths. A fixed 80 km offset hides the
 * whole line behind the viewer when an urban scrapbook comes into focus. */
export function journeyHeight(leg: TravelLeg, fraction: number) {
  // A recorded way lies on the ground, like the track that draws it.
  return leg.path ? 0 : Math.sin(Math.PI * fraction) * Math.min(400_000, leg.distanceKm * 35);
}

/** Link dated places with a raised great-circle arc when no GPS path exists.
 * Every arc moves with the globe, so a long history keeps only its newest ones.
 * `budget` is how many segments are left for them. */
export function journeyLinks(memories: readonly AtlasMemory[], scrapbook = false, legs?: TravelLeg[], budget = MAX_SEGMENTS): StoryPath[] {
  const result: StoryPath[] = [];
  const all = [...connections(memories, scrapbook, legs)];
  let segments = 0;
  for (let i = all.length; i > 0; i--) {
    const { from, to, leg } = all[i - 1]!;
    const aLat = from.lat! * Math.PI / 180;
    const aLon = from.lon! * Math.PI / 180;
    const bLat = to.lat! * Math.PI / 180;
    const bLon = to.lon! * Math.PI / 180;
    const a = [Math.cos(aLat) * Math.cos(aLon), Math.cos(aLat) * Math.sin(aLon), Math.sin(aLat)];
    const b = [Math.cos(bLat) * Math.cos(bLon), Math.cos(bLat) * Math.sin(bLon), Math.sin(bLat)];
    const angle = Math.acos(Math.max(-1, Math.min(1, a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!)));
    if (!leg && angle < 1e-4) continue;
    const steps = Math.max(12, Math.min(96, Math.ceil(angle * 64)));
    segments += steps;
    if (segments > budget) break;
    const sine = Math.sin(angle);
    const points: PathPoint[] = [];
    for (let j = 0; j <= steps; j++) {
      const t = j / steps;
      const ka = sine > 1e-5 ? Math.sin((1 - t) * angle) / sine : 1 - t;
      const kb = sine > 1e-5 ? Math.sin(t * angle) / sine : t;
      const x = ka * a[0]! + kb * b[0]!;
      const y = ka * a[1]! + kb * b[1]!;
      const z = ka * a[2]! + kb * b[2]!;
      points.push({
        lat: Math.atan2(z, Math.hypot(x, y)) * 180 / Math.PI,
        lon: Math.atan2(y, x) * 180 / Math.PI,
        height: leg ? journeyHeight(leg, t) : 80_000 + Math.sin(Math.PI * t) * 400_000,
      });
    }
    const title = leg ? travelLabel(leg) : 'Approximate journey between memories';
    result.push({ id: `journey:${i}`, title, color: '#c5e8dc', points, closed: false, width: 3, inferred: true });
  }
  return result.reverse();
}
