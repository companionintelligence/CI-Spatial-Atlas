import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  journeyStops, memoryToStory, spanKey, spanWithin, timelineBounds,
  type JourneyStop, type MemorySpan, type MemoryTrip, type Story,
} from '@companion-atlas/story';
import { approvedHistoryMemory } from '../auth/historyGrant.js';
import { fetchSpan, fetchTrips, type MemorySource, type MemorySpanRead, type PartialMemory } from '../memory/client.js';
import type { MemoryScope } from '../memory/scope.js';
import type { PhotoClock } from '../model/photoClock.js';
import type { BookSpan } from './book.js';

/** The trips that Google Timeline recognized, as far as Memory has said. */
export type Trips = { state: 'loading' } | { state: 'ready'; trips: MemoryTrip[] } | { state: 'error'; message: string };

/** The times that somebody gave camera clocks, with the clocks that could be given one (`applyPhotoClocks`). */
export type PhotoClocks = (story: Story) => { story: Story; clocks: ReadonlyMap<string, PhotoClock> };

/** How long a read of a trip or of some days may take. Memory answers a week in a few seconds. */
export const SPAN_READ_MS = 60_000;

/** A read of a span, with whether the selection of the link left part of the span out. */
interface SpanRead extends MemorySpanRead {
  clipped: boolean;
  /** None of it is inside the selection: nothing was read. */
  outside?: boolean;
}

/** What came of a trip or some days that somebody picked. */
export interface JourneyStart {
  stops: JourneyStop[];
  partial?: PartialMemory;
  /** Part of it is outside the selection of the link. That part is left out. */
  clipped: boolean;
  /** All of it is. */
  outside?: boolean;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const aborted = (error: unknown) => (error as { name?: string } | null)?.name === 'AbortError';
const NO_CLOCKS: PhotoClocks = (story) => ({ story, clocks: new Map() });

/** The same address with the same sign-in has the same memories, whichever object names them. */
const signInOf = (memory: MemorySource | null): string =>
  memory ? JSON.stringify([memory.url, memory.token ?? null, memory.apiKey ?? null, !!memory.historyScope]) : '';

/** The dates of a selection, or none. */
const datesOf = (within: MemoryScope | undefined) => ({
  ...(within?.startTime ? { startTime: within.startTime } : {}), ...(within?.endTime ? { endTime: within.endTime } : {}),
});

/** The story with only these memories in it, with a clock over them. */
function onlyThese(story: Story, ids: ReadonlySet<string>): Story {
  const media = (story.media ?? []).filter(({ id }) => ids.has(id));
  const items = (story.items ?? []).filter(({ id }) => ids.has(id));
  const rest = { ...story, media, items, timeline: undefined };
  return { ...rest, timeline: timelineBounds(rest) };
}

/**
 * The story with the memories of others that it does not have yet and a clock that spans them all. The same object
 * when there is nothing to add.
 */
export function withMemories(story: Story, others: readonly Story[]): Story {
  const known = new Set([...story.media ?? [], ...story.items ?? []].map(({ id }) => id));
  const media = [...story.media ?? []];
  const items = [...story.items ?? []];
  let { timeline } = story;
  for (const other of others) {
    for (const one of other.media ?? []) if (!known.has(one.id)) { known.add(one.id); media.push(one); }
    for (const one of other.items ?? []) if (!known.has(one.id)) { known.add(one.id); items.push(one); }
    if (!other.timeline) continue;
    const { start, stop = other.timeline.end ?? start } = other.timeline;
    const was = timeline && (timeline.stop ?? timeline.end ?? timeline.start);
    timeline = !timeline || !was ? { start, stop }
      : {
        ...timeline,
        start: Date.parse(start) < Date.parse(timeline.start) ? start : timeline.start,
        stop: Date.parse(stop) > Date.parse(was) ? stop : was,
      };
  }
  if (media.length === (story.media?.length ?? 0) && items.length === (story.items?.length ?? 0)) return story;
  return { ...story, media, items, ...(timeline ? { timeline } : {}) };
}

/**
 * A journey in one step from a connected Memory, from a trip that Google Timeline recognized or from a range of days
 * (see `journeys.ts` in the story schema): the trips to pick from and the stops of each span.
 *
 * The scrapbook keeps the spans that its stops came from, with those stops (`Book.spans`). The globe loads only the
 * newest memories, so the memories of those stops are read again here each time the Memory opens. They go on the
 * map with the rest, where the scrapbook finds them like any memory it collected.
 *
 * A link that opened Atlas with a selection of Memory (`memoryStart`, `memoryEnd`, `memoryBbox`, `memoryLimit`) is
 * never gone past: each read keeps to its dates, its area and its number of memories.
 *
 * @param given The connected Memory, or null. Its owner may give a new object for it each time.
 * @param opts.clock The camera clocks that somebody corrected, for photos that the globe has not loaded.
 * @param opts.within The selection of the link.
 */
export function useJourneys(given: MemorySource | null, { clock = NO_CLOCKS, within, timeoutMs = SPAN_READ_MS }: {
  clock?: PhotoClocks;
  within?: MemoryScope;
  timeoutMs?: number;
} = {}) {
  const signIn = signInOf(given);
  const [owner, setOwner] = useState(signIn);
  /** The Memory as it was given first with this sign-in. */
  const [memory, setMemory] = useState(given);
  /** Somebody can pick a trip: the list is read then, once for each Memory. */
  const [listTrips, setListTrips] = useState(false);
  const [wanted, setWanted] = useState<readonly BookSpan[]>([]);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, SpanRead>>(() => new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [trips, setTrips] = useState<Trips | null>(null);
  const reading = useRef(new Map<string, Promise<SpanRead>>());
  /** The token of a history approval, when Portal gave a new one after the first ran out. */
  const token = useRef<string | null>(null);
  /** The Memory that answers count only while it is still the one connected. */
  const current = useRef(memory);
  current.current = memory;
  // Another Memory, or another sign-in to it, has other memories.
  if (owner !== signIn) {
    setOwner(signIn);
    setMemory(given);
    setLoaded(new Map());
    setFailed(new Map());
    setTrips(null);
    token.current = null;
  }

  /**
   * Reads from the Memory. A history approval outlasts its token. Atlas keeps the token that it opened with, so a
   * read that fails with it asks Portal for the current one once (as `freshMedia.ts` does). Only for the same Memory.
   */
  const withToken = useCallback(async <T,>(read: (src: MemorySource) => Promise<T>): Promise<T> => {
    if (!memory) throw new Error('Connect a Companion Memory to make a journey from it.');
    try {
      return await read(token.current ? { ...memory, token: token.current } : memory);
    } catch (error) {
      // A span that is none stays one with any token. One that took too long would take as long again.
      if (!memory.historyScope || error instanceof RangeError || aborted(error)) throw error;
      const fresh = await approvedHistoryMemory();
      if (fresh.url !== memory.url) throw new Error('Your Memory connection changed. Reload Atlas to continue.');
      token.current = fresh.token ?? null;
      return read({ ...memory, token: fresh.token });
    }
  }, [memory]);

  /** The memories of a span, read once for each Memory. Rejects with a message that can be shown. */
  const read = useCallback(async (span: MemorySpan): Promise<SpanRead> => {
    if (!memory) throw new Error('Connect a Companion Memory to make a journey from it.');
    const key = spanKey(span);
    // What another sign-in is reading is not for this one.
    const asked = `${signInOf(memory)} ${key}`;
    let request = reading.current.get(asked);
    if (!request) {
      const part = spanWithin(span, datesOf(within));
      if (!part) {
        const empty = { search: { totalCount: 0, edges: [] } };
        request = Promise.resolve({ result: empty, story: memoryToStory(empty), clipped: true, outside: true });
      } else {
        const stop = new AbortController();
        let late = false;
        const timer = setTimeout(() => { late = true; stop.abort(); }, timeoutMs);
        request = withToken((src) => fetchSpan(src, part.span, { within, signal: stop.signal }))
          .then((found) => ({ ...found, clipped: part.clipped }))
          .catch((error: unknown) => {
            if (!late) throw error;
            const seconds = Math.max(1, Math.round(timeoutMs / 1000));
            throw new Error(`Companion Memory did not answer within ${seconds} second${seconds === 1 ? '' : 's'}.`);
          })
          .finally(() => clearTimeout(timer));
      }
      reading.current.set(asked, request);
    }
    try {
      const found = await request;
      if (current.current === memory) {
        setLoaded((was) => new Map(was).set(key, found));
        setFailed((was) => (was.has(key) ? new Map([...was].filter(([one]) => one !== key)) : was));
      }
      return found;
    } catch (error) {
      if (current.current === memory) setFailed((was) => new Map(was).set(key, message(error)));
      throw error;
    } finally {
      if (reading.current.get(asked) === request) reading.current.delete(asked);
    }
  }, [memory, within, timeoutMs, withToken]);

  /** The spans that the scrapbook has now, with their stops. Their memories stay on the map while it keeps them. */
  const want = useCallback((spans: readonly BookSpan[]) => setWanted(spans), []);
  /** Reads the trips, unless they are read already. After a failure, once more. */
  const wantTrips = useCallback(() => {
    setListTrips(true);
    setTrips((was) => (was?.state === 'error' ? null : was));
  }, []);
  /** Reads again the spans that could not be read. */
  const retry = useCallback(() => setFailed(new Map()), []);

  /** The memories of each span as the globe shows them, with the camera clocks that somebody corrected. */
  const clocked = useMemo(() => new Map([...loaded].map(([key, found]) => [key, clock(found.story)])), [loaded, clock]);

  /** The stops of a trip or of some days that somebody picked. The scrapbook keeps those it takes. */
  const start = useCallback(async (span: MemorySpan): Promise<JourneyStart> => {
    const found = loaded.get(spanKey(span)) ?? await read(span);
    const { story } = clock(found.story);
    return {
      stops: journeyStops(found.result, story.media),
      clipped: found.clipped,
      ...(found.outside ? { outside: true } : {}),
      ...(found.partial ? { partial: found.partial } : {}),
    };
  }, [loaded, read, clock]);

  useEffect(() => {
    if (!memory) return;
    for (const span of wanted) {
      const key = spanKey(span);
      // One that failed is read again once somebody asks for that, or the Memory opens again.
      if (!loaded.has(key) && !failed.has(key) && !reading.current.has(`${signInOf(memory)} ${key}`)) void read(span).catch(() => {});
    }
  }, [memory, wanted, loaded, failed, read]);

  useEffect(() => {
    if (!memory || !listTrips || trips) return;
    setTrips({ state: 'loading' });
    withToken((src) => fetchTrips(src, { within })).then(
      (found) => { if (current.current === memory) setTrips({ state: 'ready', trips: found }); },
      (error: unknown) => { if (current.current === memory) setTrips({ state: 'error', message: message(error) }); },
    );
  }, [memory, listTrips, trips, within, withToken]);

  const inUse = useMemo(() => wanted.flatMap((span) => {
    const key = spanKey(span);
    const found = loaded.get(key);
    const shown = clocked.get(key);
    return found && shown ? [{ span, found, shown }] : [];
  }), [wanted, loaded, clocked]);
  /** The memories of the stops that the scrapbook kept, for the map. The same array while they are the same. */
  const memories = useMemo(() => inUse.map(({ span, shown }) =>
    onlyThese(shown.story, new Set(span.stops.flatMap(({ members }) => members)))), [inUse]);
  /** The camera clocks of their photos, which can be corrected as the globe's can. */
  const clocks = useMemo(() => {
    const all = new Map<string, PhotoClock>();
    for (const { span, shown } of inUse) {
      const ids = new Set(span.stops.flatMap(({ members }) => members));
      for (const [id, one] of shown.clocks) if (ids.has(id)) all.set(id, one);
    }
    return all;
  }, [inUse]);
  /** The picture of each stop that has none of its own: a visit, with the first photo taken during it. */
  const pictures = useMemo(() => new Map(wanted.flatMap(({ stops }) =>
    stops.flatMap(({ id, picture }) => (picture ? [[id, picture] as const] : [])))), [wanted]);
  /** Stops are on their way. The scrapbook does not know them yet. */
  const pending = !!memory && wanted.some((span) => !loaded.has(spanKey(span)) && !failed.has(spanKey(span)));
  /** Why the stops of a span that the scrapbook has could not be read. */
  const error = wanted.map((span) => failed.get(spanKey(span))).find(Boolean);
  /** The selection of the link leaves out part of a trip or of the days that the scrapbook has. */
  const clipped = inUse.some(({ found }) => found.clipped);

  return { trips, start, want, wantTrips, retry, memories, clocks, pictures, pending, error, clipped };
}
