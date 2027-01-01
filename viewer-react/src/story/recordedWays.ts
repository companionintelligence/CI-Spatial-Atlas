import { RECORDED_ROUTE_ID, type Story, type TrackSample } from '@companion-atlas/story';
import { haversineMetres, type LatLon } from '../location/logic.js';
import type { TravelLeg } from './travel.js';

/** Metres. A stop lies a little off the path: a view from across the road, a bench in the park. */
const NEAR = 1000;
/** Degrees of latitude that are surely farther than that. It spares most of a long recording the exact distance. */
const FAR = 0.01;

interface Stop extends LatLon { timeMs: number; undated?: boolean }
interface Recording { path: TrackSample[]; start: number; stop: number }

const recordingOf = (path: readonly TrackSample[]): Recording =>
  ({ path: [...path], start: Date.parse(path[0]!.time), stop: Date.parse(path[path.length - 1]!.time) });

/** A pause splits a recording into tracks. One that begins where an earlier one ended goes on with it. */
function joined(recordings: Recording[]): Recording[] {
  const whole: Recording[] = [];
  for (const next of recordings.sort((a, b) => a.start - b.start)) {
    const [from] = next.path;
    // Another person's walk of the same hours may stand between the two.
    let last: Recording | undefined;
    for (const one of whole) {
      const end = one.path[one.path.length - 1]!;
      if (one.stop <= next.start && !(last && last.stop > one.stop)
        && Math.abs(end.lat - from!.lat) < FAR && haversineMetres(end, from!) <= NEAR) last = one;
    }
    if (last) {
      for (const sample of next.path) last.path.push(sample);
      last.stop = next.stop;
    } else whole.push(next);
  }
  return whole;
}

/** Where a recording was at a moment, or nothing outside its time. */
function positionAt({ path, start: first, stop }: Recording, ms: number): LatLon | undefined {
  // Asked for every pair of stops, and most recordings are of another day.
  if (!(first <= ms && ms <= stop)) return undefined;
  const time = (i: number) => Date.parse(path[i]!.time);
  let lo = 0, hi = path.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (time(mid) <= ms) lo = mid; else hi = mid;
  }
  const start = time(lo), end = time(hi);
  const a = path[lo]!, b = path[hi]!;
  const share = end > start ? (ms - start) / (end - start) : 0;
  const east = ((b.lon - a.lon + 540) % 360) - 180;
  return { lat: a.lat + (b.lat - a.lat) * share, lon: a.lon + east * share };
}

/**
 * Answers whether a recording was at both stops, at their times where they have one. Then it shows the way between them,
 * and a straight line beside it would be a wrong guess.
 */
export function recordedWays(story: Pick<Story, 'items'> | null | undefined): (from: Stop, to: Stop) => boolean {
  const recordings = joined((story?.items ?? []).flatMap((item) =>
    (item.type === 'track' && item.path.length > 1 ? [recordingOf(item.path)] : [])));
  const passed = (recording: Recording, stop: Stop) => {
    // Nobody knows when. It is enough that the recording came by.
    if (stop.undated) return recording.path.some((at) => Math.abs(at.lat - stop.lat) < FAR && haversineMetres(at, stop) <= NEAR);
    const there = positionAt(recording, stop.timeMs);
    return !!there && haversineMetres(there, stop) <= NEAR;
  };
  return (from, to) => recordings.some((recording) => passed(recording, from) && passed(recording, to));
}

/** How far a recorded way may reach past the times of its leg: a clock rounds, a stop's time is to the minute. */
const SLACK = 60_000;

/** Whether a recorded way, in the order of time, lies in the time of a leg. */
export function liesInLeg(leg: TravelLeg, path: readonly TrackSample[], slack = SLACK): boolean {
  return path.length > 1 && leg.mode !== 'invalid'
    && leg.startMs - slack <= Date.parse(path[0]!.time) && Date.parse(path.at(-1)!.time) <= leg.endMs + slack;
}

/**
 * The legs of a journey, each with the recorded way that a journey saved for it (`RECORDED_ROUTE_ID`):
 * Atlas draws that one and estimates the rest. Nothing when the story has any other track (an
 * imported ride under the stops of a day, say), or a way that lies in no leg's time: then it shows
 * the journey as it always has, as a whole. No leg gets an estimate then.
 */
export function withRecordedRoutes(legs: readonly TravelLeg[], story: Pick<Story, 'items'> | null | undefined): TravelLeg[] | undefined {
  const tracks = (story?.items ?? []).filter((item) => item.type === 'track' && item.path.length > 1);
  if (!tracks.length) return [...legs];
  const ways = new Map<TravelLeg, TrackSample[]>();
  const byDestination = new Map(legs.map(leg => [leg.to.id, leg]));
  for (const track of tracks) {
    if (track.type !== 'track' || !track.id.startsWith(RECORDED_ROUTE_ID)) return undefined;
    const path = [...track.path].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    // A short recording may fit the previous leg's rounding allowance too. Use its saved
    // destination first. When a copy has new scene IDs, prefer an exact time match.
    const destination = 'sb-' + track.id.slice(RECORDED_ROUTE_ID.length);
    const leg = byDestination.get(destination)
      ?? legs.find(one => liesInLeg(one, path, 0))
      ?? legs.find(one => liesInLeg(one, path));
    if (!leg || !liesInLeg(leg, path)) return undefined;
    ways.set(leg, [...(ways.get(leg) ?? []), ...path]);
  }
  return legs.map((leg) => {
    const path = ways.get(leg);
    return path ? { ...leg, path: path.sort((a, b) => Date.parse(a.time) - Date.parse(b.time)) } : leg;
  });
}
