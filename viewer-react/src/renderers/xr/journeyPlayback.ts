import { latestLocated, xrVisit } from '../../story/resume.js';
import type { Story } from '@companion-atlas/story';
import { activeMemoryAt, type AtlasMemory } from '../../model/atlasModel.js';
import { byTime, momentIn, storyFraction, storyPlaybackDuration, storyStops } from '../../model/storyClock.js';
import { activeLeg, travelLegs, type TravelLeg } from '../../story/travel.js';
import { withRecordedRoutes } from '../../story/recordedWays.js';
import { chosenMode, isScrapbook, legMetrics, travelLabel } from '../../story/travelDisplay.js';
import { haversineMetres } from '../../location/logic.js';
import { EARTH_RADIUS_M } from './worldTransform.js';

export interface JourneyPlayback {
  times: number[];
  duration: number;
  legs: TravelLeg[];
}

export function locatedStops(memories: readonly AtlasMemory[]) {
  return memories.filter(m => m.lat != null && m.lon != null && Number.isFinite(m.timeMs))
    .sort(byTime);
}

/** The stops that a journey plays. One without a date shares the time of the last, and is not on the way. */
const onTheWay = (stops: readonly AtlasMemory[]) => stops.filter((stop) => !stop.offClock);

/** One stop for each moment of a journey. */
export function journeyRoute(stops: readonly AtlasMemory[], times: readonly number[]): AtlasMemory[] {
  const at = new Map(onTheWay(stops).map((stop) => [stop.timeMs, stop]));
  return times.map((ms) => at.get(ms)!);
}

/** Personal history and scrapbooks share the web clock. Keep missing locations
 * in the travel input so two nonadjacent observations never become a leg.
 * A track-bearing story has no estimated legs, unless each track is the
 * recorded way of one leg (the same rule as the web globe, `scrapbookPlan`). */
export function playbackFor(story: Story, memories: AtlasMemory[], fromMemory: boolean): JourneyPlayback | null {
  if (!fromMemory && !isScrapbook(story)) return null;
  const times = storyStops(onTheWay(locatedStops(memories)).map(m => m.timeMs));
  return { times, duration: storyPlaybackDuration(times.length), legs: withRecordedRoutes(travelLegs(memories), story) ?? [] };
}

/** A map opens at a stop. One without a date is at no end of the clock, which then starts from its beginning. */
export const opensAt = (stop: AtlasMemory, timeline: { startMs: number }) =>
  ({ id: stop.id, timeMs: stop.offClock ? timeline.startMs : stop.timeMs });

/** A web handoff can be partway through a trip. Never advance to tomorrow's
 * photo because it happens to be closer to the requested instant. */
export function openingMoment(
  memories: AtlasMemory[], timeline: { startMs: number; stopMs: number }, requested: number | null,
  ordinal?: string | null,
) {
  const stops = locatedStops(memories);
  const ms = requested === null ? null : momentIn(stops, timeline, requested);
  if (ms === null) {
    const latest = latestLocated(stops);
    return latest ? opensAt(latest, timeline) : { id: null, timeMs: null };
  }
  const stop = (ms === requested ? xrVisit(stops, ms, ordinal) : null) ?? activeMemoryAt(stops, ms);
  return { id: stop?.id ?? null, timeMs: ms };
}

export function playbackLabel(journey: JourneyPlayback | null, ms: number | null) {
  const leg = journey && ms !== null ? activeLeg(journey.legs, ms) : null;
  return leg && chosenMode(leg) !== 'skip' ? [travelLabel(leg), legMetrics(leg)] : [];
}

/** Both the flat arrows and B/Y use the selected id, including for two
 * different memories taken at exactly the same time. */
export function stepStop(stops: AtlasMemory[], id: string | null, direction: number, ms: number | null = null) {
  if (!stops.length) return;
  const index = stops.findIndex(stop => stop.id === id);
  // A scrub can land in a gap wider than the pin visibility window.
  // Step relative to that date even when there's no selected pin.
  if (index < 0 && ms !== null) {
    const next = stops.findIndex(stop => stop.timeMs > ms);
    if (next < 0) return direction > 0 ? stops[0] : stops.at(-1);
    return direction > 0 ? stops[next] : stops.at(next - 1);
  }
  const start = index < 0 && direction < 0 ? 0 : index;
  return stops[(start + direction + stops.length) % stops.length];
}

type Place = Pick<AtlasMemory, 'lat' | 'lon'>;

export function centroid(memories: readonly Place[]): { lat: number; lon: number } {
  // Average on the sphere, not in degrees: memories either side of the date
  // line average to the middle of the Atlantic if you average longitudes.
  let x = 0;
  let y = 0;
  let z = 0;
  let n = 0;
  for (const m of memories) {
    if (m.lat == null || m.lon == null) continue;
    const lat = (m.lat * Math.PI) / 180;
    const lon = (m.lon * Math.PI) / 180;
    x += Math.cos(lat) * Math.cos(lon);
    y += Math.cos(lat) * Math.sin(lon);
    z += Math.sin(lat);
    n++;
  }
  if (n === 0) return { lat: 20, lon: 0 };
  return {
    lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI,
    lon: (Math.atan2(y, x) * 180) / Math.PI,
  };
}

const DEGREE_M = EARTH_RADIUS_M * Math.PI / 180;
/** How far from the middle of the globe a place still shows well. At arm's length its edge is at about 74 degrees. */
const IN_VIEW_M = 55 * DEGREE_M;

const between = (a: Place, b: Place) => haversineMetres({ lat: a.lat!, lon: a.lon! }, { lat: b.lat!, lon: b.lon! });

/** The middle of the way from one stop to the next, or the one ahead when no side of the Earth shows both. */
const middleOf = (from: Place, to: Place) => centroid(between(from, to) < 130 * DEGREE_M ? [from, to] : [to]);

/** Fit the actual observations, including both ends of a hidden link, without
 * making up a path between them. Average unit vectors across the date line.
 * A trip around the Earth does not fit: then `from` and `to` are in the middle. */
export function journeyFrame(stops: AtlasMemory[], from: Place = stops[0]!, to: Place = from) {
  const played = onTheWay(stops);
  const centre = centroid(played);
  let extent = 0;
  for (const stop of played) {
    extent = Math.max(extent, haversineMetres(centre, { lat: stop.lat!, lon: stop.lon! }));
  }
  const radius = Math.max(0.45, EARTH_RADIUS_M * 0.34 / Math.max(900, extent));
  return { ...(extent > IN_VIEW_M ? middleOf(from, to) : centre), radius };
}

/** Which of `times` comes before what plays at `ms`. The last one has nothing after it. */
export function legIndex(times: readonly number[], ms: number): number {
  const last = times.length - 1;
  return Math.max(0, Math.min(last - 1, Math.floor(storyFraction(times, ms) * last + 1e-9)));
}

/** What the globe has to face for the way from one stop to the next, or null when both show well from above `view`. */
export function aimForLeg(view: Place, from: Place, to: Place) {
  return [from, to].every((end) => between(view, end) < IN_VIEW_M) ? null : middleOf(from, to);
}

interface Input {
  handedness: XRHandedness;
  hand?: object | null;
  gamepad?: { buttons: readonly { pressed: boolean; value: number }[]; axes?: readonly number[] } | null;
}

/** xr-standard buttons. A left stick click plays only when there is a
 * timeline to play. The right stick always opens comfort settings. A tracked
 * hand has none of these: some headsets send its closed fist as A or X. */
export function journeyButtons(inputs: Iterable<Input>, canPlay: boolean) {
  let recenter = false, play = false, comfort = false, direction = 0;
  for (const input of inputs) {
    const buttons = input.gamepad?.buttons;
    if (!buttons || input.hand) continue;
    const left = input.handedness === 'left';
    if (buttons[4]?.pressed || buttons[4]?.value > 0.6) recenter = true;
    if (buttons[5]?.pressed || buttons[5]?.value > 0.6) direction = left ? -1 : 1;
    if (buttons[3]?.pressed || buttons[3]?.value > 0.6) {
      if (left && canPlay) play = true;
      else comfort = true;
    }
  }
  return { recenter, play, comfort, direction };
}

/** The same buttons inside a street: A or X goes back, B, Y and a stick go along it, and a stick turns. */
export function streetButtons(inputs: Iterable<Input>) {
  let close = false, step = 0, turn = 0;
  for (const input of inputs) {
    const pad = input.gamepad;
    if (!pad || input.hand) continue;
    const x = pad.axes?.[2] ?? pad.axes?.[0] ?? 0;
    const y = pad.axes?.[3] ?? pad.axes?.[1] ?? 0;
    if (pad.buttons[4]?.pressed) close = true;
    if (pad.buttons[5]?.pressed) step = input.handedness === 'left' ? -1 : 1;
    else if (Math.abs(y) > 0.7 && Math.abs(y) > Math.abs(x)) step = y < 0 ? 1 : -1;
    else if (Math.abs(x) > 0.7) turn = Math.sign(x);
  }
  return { close, step, turn };
}
