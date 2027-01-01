/**
 * A journey made in one step from Companion Memory: from a trip that Google Timeline recognized, or from a range of
 * days. Memory's `google_timeline` importer writes a stay at a place as a `visit` event, a movement between places as
 * a `travel` event and Google's own trip summary as a `journey` event over the whole trip.
 *
 * Both ways read with the located search that the globe uses (`LOCATED_MEDIA_QUERY`, or `LOCATED_HISTORY_QUERY` for a
 * `history` sign-in), so nothing here asks Memory for a field or a filter that such a sign-in may not use. Kept free of
 * `fetch`, like `memory.ts`: the viewer and the server do the transport.
 */
import { mediaItemsFromMemory, locatedMarkersFromMemory } from './memory.js';
import { instantMs } from './normalize.js';
import type { GeoPoint } from './schema.js';

/** A stay at one place. */
export const VISIT_EVENT = 'visit';
/** A movement from one place to the next. It is the way between two stops. It is no stop itself. */
export const TRAVEL_EVENT = 'travel';
/** Google's summary of a whole trip. It spans the stops and is no stop itself. */
export const TRIP_EVENT = 'journey';

/** Two instants, the first no later than the second. */
export interface MemorySpan {
  start: string;
  end: string;
}

/** A trip that Google Timeline recognized, as a Memory event. */
export interface MemoryTrip {
  /** As the globe has it: `mem:<event id>`. */
  id: string;
  title: string;
  start: string;
  end: string;
  place?: string;
  location?: GeoPoint;
}

/** One stop of a journey, made of one memory or of several at the same place. */
export interface JourneyStop {
  /** The memory that stands for the stop, as the globe has it: the visit when there is one, else the first memory. */
  id: string;
  /** Every memory in the stop, in time order. `id` is one of them. */
  memberIds: string[];
  /** The first photo or video in the stop, when `id` has none of its own. */
  pictureId?: string;
  title?: string;
  place?: string;
  start: string;
  /** Only when the stop lasted. */
  end?: string;
  lat: number;
  lon: number;
}

/**
 * Two memories further apart than this are at different places: about the size of a large building. Two cafes on one
 * street can be closer than this. Timeline gives each of them a place id of its own (see `samePlace`).
 */
export const SAME_PLACE_METRES = 100;
/** A stop goes on when the next memory at its place follows within this: Timeline splits a stay, a camera takes a burst. */
export const SAME_STOP_GAP_MINUTES = 15;

/** The variables for the trips: located `journey` events, the newest first. */
export const tripSearchVariables = (): { eventTypes: string[] } => ({ eventTypes: [TRIP_EVENT] });

/**
 * The variables for everything in a span. Memory finds an event by when it starts, so a visit that began the evening
 * before the first day is not in it. Throws a `RangeError` for a span that is no span: a missing or unreadable end, or
 * one before the start. An unfiltered search would read the person's whole history instead.
 */
export function spanSearchVariables(span: MemorySpan): { startTime: string; endTime: string } {
  const [start, end] = [span.start, span.end].map((text) => (typeof text === 'string' ? instantMs(text) : NaN));
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new RangeError('A journey needs a first and a last day.');
  if (start! > end!) throw new RangeError('The first day must come before the last one.');
  return { startTime: new Date(start!).toISOString(), endTime: new Date(end!).toISOString() };
}

/** The same span, whichever way its instants are written. */
export const spanKey = (span: MemorySpan): string => {
  const { startTime, endTime } = spanSearchVariables(span);
  return `${startTime}/${endTime}`;
};

interface EventNode {
  __typename?: string;
  id?: string;
  eventType?: string | null;
  title?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  locationName?: string | null;
  locationCoordinates?: unknown;
  timeSource?: string | null;
  location?: { name?: string | null } | null;
}

function edgesOf(result: unknown): unknown[] {
  const edges = (result as { search?: { edges?: unknown } } | null)?.search?.edges;
  return Array.isArray(edges) ? edges : [];
}

const nodeOf = (edge: unknown): EventNode | undefined => (edge as { node?: EventNode } | null)?.node ?? undefined;

/** The trips in a located search for `journey` events, the newest first. One without a real date is left out. */
export function tripsFromMemory(result: unknown): MemoryTrip[] {
  const markers = new Map(locatedMarkersFromMemory(result).map((marker) => [marker.id, marker]));
  const trips = new Map<string, MemoryTrip & { ms: number }>();
  for (const node of edgesOf(result).map(nodeOf)) {
    if (node?.__typename !== 'EventType' || !node.id || node.eventType !== TRIP_EVENT) continue;
    if (node.timeSource === 'ingest' || !node.startTime) continue;
    const ms = instantMs(node.startTime);
    if (!Number.isFinite(ms)) continue;
    const endMs = node.endTime ? instantMs(node.endTime) : NaN;
    const id = `mem:${node.id}`;
    const place = node.location?.name ?? node.locationName ?? undefined;
    trips.set(id, {
      id, ms,
      title: node.title?.trim() || place || 'Trip',
      start: new Date(ms).toISOString(),
      end: new Date(Number.isFinite(endMs) && endMs >= ms ? endMs : ms).toISOString(),
      ...(place ? { place } : {}),
      ...(markers.get(id)?.position ? { location: markers.get(id)!.position } : {}),
    });
  }
  return [...trips.values()].sort((a, b) => b.ms - a.ms || (a.id < b.id ? -1 : 1)).map(({ ms: _ms, ...trip }) => trip);
}

/** Whether an event is the way between stops or a summary over them, rather than a stop. */
const isMovement = (node: EventNode | undefined): boolean =>
  node?.eventType === TRAVEL_EVENT || node?.eventType === TRIP_EVENT;

/**
 * The same search result without `travel` and `journey` events. What is left is what happened at places: visits,
 * photos and every other memory with a place. Project it with `memoryToStory` as the globe does.
 */
export function withoutMovement<T extends object>(result: T): T {
  const edges = edgesOf(result);
  const kept = edges.filter((edge) => !isMovement(nodeOf(edge)));
  if (kept.length === edges.length) return result;
  const search = (result as { search: object }).search;
  return { ...result, search: { ...search, edges: kept } } as T;
}

interface Candidate {
  id: string;
  visit: boolean;
  picture: boolean;
  startMs: number;
  endMs: number;
  lat: number;
  lon: number;
  placeId?: string;
  title?: string;
  place?: string;
}

function metresApart(a: Pick<Candidate, 'lat' | 'lon'>, b: Pick<Candidate, 'lat' | 'lon'>): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Whether two memories are at one place. The place that Memory linked both to decides. Without one, two visits that
 * have different names are two places, however close: a hotel and the cafe next door. Else they are close.
 */
function samePlace(a: Candidate, b: Candidate): boolean {
  if (a.placeId && b.placeId) return a.placeId === b.placeId;
  if (a.visit && b.visit && a.title && b.title && a.title !== b.title) return false;
  return metresApart(a, b) <= SAME_PLACE_METRES;
}

/** What the located memories of a search are, with the time and the place that put them in order. */
function candidates(result: unknown): Candidate[] {
  const types = new Map<string, string | undefined>(edgesOf(result).flatMap((edge) => {
    const node = nodeOf(edge);
    return node?.id ? [[`mem:${node.id}`, node.eventType ?? undefined] as const] : [];
  }));
  const found: Candidate[] = [];
  const span = (startMs: number, minutes?: number) => ({ startMs, endMs: startMs + Math.max(0, minutes ?? 0) * 60_000 });
  for (const media of mediaItemsFromMemory(result)) {
    // A date that is only when it was imported says nothing of where somebody was then.
    const ms = media.capturedAt ? instantMs(media.capturedAt) : NaN;
    if (media.timeEstimated || !Number.isFinite(ms) || !media.location || isMovement({ eventType: types.get(media.id) })) continue;
    found.push({
      id: media.id, visit: types.get(media.id) === VISIT_EVENT, picture: true, ...span(ms, media.durationMinutes),
      lat: media.location.lat, lon: media.location.lon, title: media.caption, place: media.locationName,
    });
  }
  for (const marker of locatedMarkersFromMemory(result)) {
    const at = typeof marker.time === 'object' ? marker.time?.at : undefined;
    const ms = at ? instantMs(at) : NaN;
    if (!Number.isFinite(ms) || isMovement({ eventType: types.get(marker.id) })) continue;
    found.push({
      id: marker.id, visit: types.get(marker.id) === VISIT_EVENT, picture: false, ...span(ms, marker.durationMinutes),
      lat: marker.position.lat, lon: marker.position.lon, placeId: marker.placeId, title: marker.title, place: marker.placeName,
    });
  }
  return found.sort((a, b) => a.startMs - b.startMs || (a.id < b.id ? -1 : 1));
}

/**
 * The stops of a journey, in time order, from a located search over its span. `travel` and `journey` events are left
 * out. So is anything without a real date. A day of photos and of visits that Timeline split would otherwise be
 * 80 stops, so a memory joins the stop before it when:
 *
 * - the stop has a visit, the memory is no visit and it began before that visit ended: a photo taken there, or
 *   anything else that happened during the stay, wherever the phone put it; or
 * - it began at most `SAME_STOP_GAP_MINUTES` after the stop ended, at the same place (`samePlace`, measured from the
 *   memory that stands for the stop, so that a walk does not drift from one place to the next).
 *
 * Only a visit makes a stop last: a booking that spans the whole week at the hotel must not swallow the days in it.
 * A visit stands for its stop with its title and its place. The first photo in the stop is its picture. Without
 * a visit the first memory stands for it.
 */
export function journeyStops(result: unknown): JourneyStop[] {
  interface Stop { lead: Candidate; members: Candidate[]; reachMs: number; visitEndMs?: number }
  const reach = (memory: Candidate) => (memory.visit ? memory.endMs : memory.startMs);
  const stops: Stop[] = [];
  for (const memory of candidates(result)) {
    const last = stops.at(-1);
    const during = last?.visitEndMs !== undefined && !memory.visit && memory.startMs <= last.visitEndMs;
    const next = !!last && memory.startMs - last.reachMs <= SAME_STOP_GAP_MINUTES * 60_000 && samePlace(last.lead, memory);
    if (!last || !(during || next)) {
      stops.push({ lead: memory, members: [memory], reachMs: reach(memory), ...(memory.visit ? { visitEndMs: memory.endMs } : {}) });
      continue;
    }
    last.members.push(memory);
    last.reachMs = Math.max(last.reachMs, reach(memory));
    if (memory.visit) last.visitEndMs = Math.max(last.visitEndMs ?? memory.endMs, memory.endMs);
    if (memory.visit && !last.lead.visit) last.lead = memory;
  }
  return stops.map(({ lead, members, reachMs }) => {
    const startMs = members[0]!.startMs;
    const endMs = Math.max(reachMs, lead.endMs);
    const picture = lead.picture ? undefined : members.find((member) => member.picture)?.id;
    return {
      id: lead.id,
      memberIds: members.map(({ id }) => id),
      ...(picture ? { pictureId: picture } : {}),
      ...(lead.title || lead.place ? { title: lead.title ?? lead.place } : {}),
      ...(lead.place ? { place: lead.place } : {}),
      start: new Date(startMs).toISOString(),
      ...(endMs > startMs ? { end: new Date(endMs).toISOString() } : {}),
      lat: lead.lat,
      lon: lead.lon,
    };
  });
}
