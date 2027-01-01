/**
 * The way a person went between two stops of a journey and how, from the location history in
 * Companion Memory (`positionTrack`). Google Timeline writes the points of each trip there with the
 * mode Google recorded for it. Kept free of `fetch` like ./memory: the viewer and the server each
 * hand `readRecordedLegs` their own transport.
 */
import {
  POSITION_TRACK_BATCH, POSITION_TRACK_QUERIES, recordedPointsFromMemory, type RecordedPoint,
} from './memory.js';
import { metresBetween } from './ground.js';
import type { GeoPoint, TrackSample, TravelFromPrevious } from './schema.js';

export type RecordedMode = Exclude<TravelFromPrevious['mode'], 'skip'>;

/**
 * Google's activity types (Android and old Takeout, whose raw activity says `ON_FOOT` and `ON_BICYCLE`)
 * and GPX track types spelled the same way.
 */
const MODES: Record<string, RecordedMode> = {
  WALKING: 'walk', RUNNING: 'walk', HIKING: 'walk', ON_FOOT: 'walk',
  CYCLING: 'bike', ON_BICYCLE: 'bike',
  IN_PASSENGER_VEHICLE: 'car', IN_VEHICLE: 'car', IN_TAXI: 'car', MOTORCYCLING: 'car',
  IN_BUS: 'bus',
  IN_TRAIN: 'train', IN_SUBWAY: 'train', IN_TRAM: 'train',
  IN_FERRY: 'ferry', BOATING: 'ferry', SAILING: 'ferry',
  FLYING: 'flight',
};

/**
 * The Atlas mode for an activity type as a source recorded it. The iPhone export writes the same
 * words in lower case with spaces (`in passenger vehicle`). Anything else, such as `STILL` or
 * `UNKNOWN_ACTIVITY_TYPE`, has none.
 */
export function travelModeOf(activityType: string | null | undefined): RecordedMode | undefined {
  if (!activityType) return undefined;
  const key = activityType.trim().toUpperCase().replace(/[\s-]+/g, '_');
  return Object.hasOwn(MODES, key) ? MODES[key] : undefined;
}

/** One leg: from a stop, once the time spent there is over, to the next one. */
export interface LegWindow {
  from: Pick<GeoPoint, 'lat' | 'lon'>;
  to: Pick<GeoPoint, 'lat' | 'lon'>;
  startMs: number;
  endMs: number;
}

/** The recorded way of a leg and the mode that most of its time was recorded with, if any. */
export interface RecordedLeg {
  path: TrackSample[];
  mode?: RecordedMode;
}

/** Points asked for one leg. Memory thins a longer recording out to about this many, by time. */
export const LEG_MAX_POINTS = 200;
/** Fewer than this is too little to show a way that a straight line would not. */
export const LEG_MIN_POINTS = 3;
/**
 * How far past each end of a leg Atlas asks for points. The fixes on either side of a stop may be at
 * most this far apart for Atlas to tell where the trail was at the stop's time. A Google Timeline
 * trip has a fix every few minutes, so a photo taken on the train lies between two of them.
 */
export const LEG_PAD_MS = 10 * 60_000;

/** Degrees around both stops that the box for a leg reaches at least, about 11 km. */
const LEG_MARGIN = 0.1;

/**
 * `[west, south, east, north]` around both stops, as wide again as the leg on every side, so that a
 * road that bends away still fits. The short way round may cross the date line. Memory then gets an
 * east edge past 180 and splits the box there itself.
 */
function legBox({ from, to }: LegWindow): [number, number, number, number] {
  let west = Math.min(from.lon, to.lon);
  let east = Math.max(from.lon, to.lon);
  if (east - west > 180) [west, east] = [east, west + 360];
  const south = Math.min(from.lat, to.lat);
  const north = Math.max(from.lat, to.lat);
  const margin = Math.max(LEG_MARGIN, east - west, north - south);
  // Memory folds a longitude past ±180 back and splits the box at the date line.
  const round = (degrees: number) => Math.round(degrees * 1e6) / 1e6;
  return [round(west - margin), round(Math.max(-90, south - margin)), round(east + margin), round(Math.min(90, north + margin))];
}

/**
 * The `PositionTrackInput` for one leg, `LEG_PAD_MS` longer at each end for the fixes on the far side
 * of its stops. Memory counts `startTime` in and `endTime` out.
 */
export function positionTrackInput(leg: LegWindow, maxPoints = LEG_MAX_POINTS) {
  return {
    startTime: new Date(leg.startMs - LEG_PAD_MS).toISOString(),
    endTime: new Date(leg.endMs + LEG_PAD_MS).toISOString(),
    bbox: legBox(leg),
    maxPoints,
  };
}

/** Metres along the surface. The stops of a leg can be far apart, where `metresBetween` is not exact. */
function metresAcross(a: LegWindow['from'], b: LegWindow['from']): number {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * How far from its stop the recording of a leg may begin or end: a phone finds its place a little
 * after the train leaves. A photo is taken a street away from the station. Farther than this,
 * the stops and the points do not go together (a photo with the wrong time, say).
 */
const reach = (leg: LegWindow): number => Math.max(2_000, metresAcross(leg.from, leg.to) / 4);

/**
 * Where the trail was at a moment between two of its fixes, on the straight line between them, with
 * the activity of the earlier one. Nothing when a fix has that very time, when there is no fix on one
 * side or when the two are more than `LEG_PAD_MS` apart: the phone was not recording then.
 */
function trailAt(points: readonly RecordedPoint[], ms: number): RecordedPoint | undefined {
  const after = points.findIndex((p) => p.ms >= ms);
  if (after < 1 || points[after]!.ms === ms) return undefined;
  const a = points[after - 1]!;
  const b = points[after]!;
  if (b.ms - a.ms > LEG_PAD_MS) return undefined;
  const share = (ms - a.ms) / (b.ms - a.ms);
  // The short way round over the date line.
  const east = ((b.lon - a.lon + 540) % 360) - 180;
  const lon = ((a.lon + east * share + 540) % 360) - 180;
  const at: RecordedPoint = { ms, lat: a.lat + (b.lat - a.lat) * share, lon };
  return a.activityType ? { ...at, activityType: a.activityType } : at;
}

/**
 * The recorded way of a leg, from the points Memory has between its times. Nothing when there are
 * too few of them, or when the trail is away from a stop: then Atlas estimates the leg as it did
 * before. A stop is on the trail when the nearest fix inside the leg is close to it, as when a
 * recording begins a little after the train leaves. It is also on the trail when the place where the
 * trail was at the stop's time, between the fixes on either side, is close. A phone that records
 * every few minutes can have its last fix before a photo taken on the train kilometres back down
 * the line. The way then runs on to that place. The mode is the one recorded for most of the time
 * of the way. Each point counts until the next one. A point without a mode Atlas knows counts for none.
 */
export function recordedLeg(points: readonly RecordedPoint[], leg: LegWindow): RecordedLeg | undefined {
  const sorted = [...points]
    .sort((a, b) => a.ms - b.ms)
    .filter((p, i, all) => i === 0 || p.ms > all[i - 1]!.ms);
  const inside = sorted.filter((p) => p.ms >= leg.startMs && p.ms <= leg.endMs);
  if (inside.length < LEG_MIN_POINTS) return undefined;
  const near = reach(leg);
  // A fix inside the leg may reach the stop even when interpolation would put us on a different trip.
  const boundary = (ms: number, stop: LegWindow['from']) => {
    const at = trailAt(sorted, ms);
    return at && metresBetween(at, stop) <= near ? at : undefined;
  };
  const start = boundary(leg.startMs, leg.from);
  const end = boundary(leg.endMs, leg.to);
  if (!start && metresBetween(inside[0]!, leg.from) > near) return undefined;
  if (!end && metresBetween(inside.at(-1)!, leg.to) > near) return undefined;

  const way = [...(start ? [start] : []), ...inside, ...(end ? [end] : [])];
  const time = new Map<RecordedMode, number>();
  for (let i = 0; i < way.length - 1; i += 1) {
    const mode = travelModeOf(way[i]!.activityType);
    if (mode) time.set(mode, (time.get(mode) ?? 0) + way[i + 1]!.ms - way[i]!.ms);
  }
  let mode: RecordedMode | undefined;
  for (const [one, ms] of time) if (!mode || ms > time.get(mode)!) mode = one;

  const path = way.map(({ lat, lon, ms }) => ({ lat, lon, time: new Date(ms).toISOString() }));
  return mode ? { path, mode } : { path };
}

interface TrackSelection {
  startTime?: string;
  endTime?: string;
  bbox?: [number, number, number, number];
}

function inArea(point: LegWindow['from'], [west, south, east, north]: NonNullable<TrackSelection['bbox']>): boolean {
  return point.lon >= west && point.lon <= east && point.lat >= south && point.lat <= north;
}

/** Clamp the extra fixes around a stop to the selection that opened the scrapbook. */
function selectedInput(leg: LegWindow, selection: TrackSelection) {
  const input = positionTrackInput(leg);
  if (selection.startTime) {
    const start = Date.parse(selection.startTime);
    if (!(leg.startMs >= start)) return;
    if (Date.parse(input.startTime) < start) input.startTime = selection.startTime;
  }
  if (selection.endTime) {
    const end = Date.parse(selection.endTime);
    if (!(leg.endMs <= end)) return;
    // PositionTrackInput has an exclusive end. A selection includes its final millisecond.
    if (Date.parse(input.endTime) > end) input.endTime = new Date(end + 1).toISOString();
  }
  if (selection.bbox) {
    if (!inArea(leg.from, selection.bbox) || !inArea(leg.to, selection.bbox)) return;
    const [w, s, e, n] = selection.bbox;
    const [west, south, east, north] = input.bbox;
    input.bbox = [Math.max(w, west), Math.max(s, south), Math.min(e, east), Math.min(n, north)];
    // Crossing the date line can put one endpoint outside a non-wrapping box.
    if (!inArea(leg.from, input.bbox) || !inArea(leg.to, input.bbox)) return;
  }
  return input;
}

/**
 * Ask Memory for the recorded way of each leg, `POSITION_TRACK_BATCH` legs a request, one request
 * after another. For each leg: its `RecordedLeg`, null when Memory has nothing usable for it, or
 * undefined when it was not asked. It stops at the first request that fails (a Memory from before
 * `positionTrack`, a refusal, no answer) and gives that error back with what it has.
 *
 * @param send Sends one GraphQL operation and resolves with its `data`.
 */
export async function readRecordedLegs(
  send: (query: string, variables: Record<string, unknown>) => Promise<unknown>,
  legs: readonly LegWindow[],
  selection: TrackSelection = {},
): Promise<{ legs: (RecordedLeg | null | undefined)[]; error?: unknown }> {
  const found: (RecordedLeg | null | undefined)[] = legs.map(() => undefined);
  const earliest = selection.startTime ? Date.parse(selection.startTime) : -Infinity;
  const latest = selection.endTime ? Date.parse(selection.endTime) : Infinity;
  for (let first = 0; first < legs.length; first += POSITION_TRACK_BATCH) {
    const batch = legs.slice(first, first + POSITION_TRACK_BATCH).flatMap((leg, i) => {
      const input = selectedInput(leg, selection);
      return input ? [{ leg, input, index: first + i }] : [];
    });
    if (!batch.length) continue;
    let answer: unknown;
    try {
      answer = await send(
        POSITION_TRACK_QUERIES[batch.length - 1]!,
        Object.fromEntries(batch.map(({ input }, i) => [`leg${i}`, input])),
      );
    } catch (error) {
      return { legs: found, error };
    }
    batch.forEach(({ leg, index }, i) => {
      const points = recordedPointsFromMemory(answer, `leg${i}`)?.filter(p => p.ms >= earliest && p.ms <= latest);
      const bbox = selection.bbox;
      // Do not join across a missing stretch or expose an out-of-area fix from an older server.
      found[index] = points && (!bbox || points.every(point => inArea(point, bbox)))
        ? recordedLeg(points, leg) ?? null : null;
    });
  }
  return { legs: found };
}
