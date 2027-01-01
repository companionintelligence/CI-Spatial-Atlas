import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { spanKey, type MemorySpan, type MemoryTrip, type Story } from '@companion-atlas/story';
import { fetchSpanStops, fetchTrips, type MemorySource, type MemorySpanStops } from '../memory/client.js';
import { withSpans } from './book.js';

/** The trips that Google Timeline recognized, as far as Memory has said. */
export type Trips = { state: 'loading' } | { state: 'ready'; trips: MemoryTrip[] } | { state: 'error'; message: string };

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The same address with the same sign-in has the same memories, whichever object names them. */
const signInOf = (memory: MemorySource | null): string =>
  memory ? JSON.stringify([memory.url, memory.token ?? null, memory.apiKey ?? null, !!memory.historyScope]) : '';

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
 * A journey in one step, from a trip that Google Timeline recognized or from a range of days (see `journeys.ts` in the
 * story schema): the trips to pick from and the stops of each span.
 *
 * The scrapbook keeps the spans that its stops came from (`Book.spans`). The globe loads only the newest memories, so
 * the memories of those spans are read again here each time the Memory opens. They go on the map with the rest. There
 * the scrapbook finds them like any memory it collected.
 *
 * @param given The connected Memory, or null. Its owner may give a new object for it each time.
 */
export function useJourneys(given: MemorySource | null) {
  const signIn = signInOf(given);
  const [owner, setOwner] = useState(signIn);
  /** The Memory as it was given first with this sign-in. */
  const [memory, setMemory] = useState(given);
  /** Somebody can pick a trip: the list is read then, once for each Memory. */
  const [listTrips, setListTrips] = useState(false);
  const [wanted, setWanted] = useState<readonly MemorySpan[]>([]);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, MemorySpanStops>>(() => new Map());
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [trips, setTrips] = useState<Trips | null>(null);
  const reading = useRef(new Map<string, Promise<MemorySpanStops>>());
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
  }

  /** The stops of a span, read once for each Memory. Rejects with a message that can be shown. */
  const read = useCallback(async (span: MemorySpan): Promise<MemorySpanStops> => {
    if (!memory) throw new Error('Connect a Companion Memory to make a journey from it.');
    const key = spanKey(span);
    // What another sign-in is reading is not for this one.
    const asked = `${signInOf(memory)} ${key}`;
    const request = reading.current.get(asked) ?? fetchSpanStops(memory, span);
    reading.current.set(asked, request);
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
  }, [memory]);

  /** The spans that the scrapbook has now. Their memories stay on the map while it keeps them. */
  const want = useCallback((spans: readonly MemorySpan[]) => setWanted(spans), []);
  /** Reads the trips, unless they are read already. */
  const wantTrips = useCallback(() => setListTrips(true), []);

  /** The stops of a span that somebody picked. Its memories are on the map from now on. */
  const start = useCallback(async (span: MemorySpan): Promise<MemorySpanStops> => {
    const found = loaded.get(spanKey(span)) ?? await read(span);
    setWanted((was) => withSpans(was, [span]));
    return found;
  }, [loaded, read]);

  useEffect(() => {
    if (!memory) return;
    for (const span of wanted) {
      const key = spanKey(span);
      // One that failed is read again once somebody picks it again, or the Memory opens again.
      if (!loaded.has(key) && !failed.has(key) && !reading.current.has(`${signInOf(memory)} ${key}`)) void read(span).catch(() => {});
    }
  }, [memory, wanted, loaded, failed, read]);

  useEffect(() => {
    if (!memory || !listTrips || trips) return;
    setTrips({ state: 'loading' });
    fetchTrips(memory).then(
      (found) => { if (current.current === memory) setTrips({ state: 'ready', trips: found }); },
      (error: unknown) => { if (current.current === memory) setTrips({ state: 'error', message: message(error) }); },
    );
  }, [memory, listTrips, trips]);

  const inUse = useMemo(() => wanted.flatMap((span) => loaded.get(spanKey(span)) ?? []), [wanted, loaded]);
  /** The memories of the spans, for the map. The same array while they are the same. */
  const memories = useMemo(() => inUse.map(({ story }) => story), [inUse]);
  /** The picture of each stop that has none of its own: a visit, with the first photo taken during it. */
  const pictures = useMemo(() => new Map(inUse.flatMap(({ stops }) =>
    stops.flatMap(({ id, pictureId }) => (pictureId ? [[id, pictureId] as const] : [])))), [inUse]);
  /** Stops are on their way. The scrapbook does not know them yet. */
  const pending = !!memory && wanted.some((span) => !loaded.has(spanKey(span)) && !failed.has(spanKey(span)));
  /** Why the stops of a span that the scrapbook has could not be read. */
  const error = wanted.map((span) => failed.get(spanKey(span))).find(Boolean);

  return { trips, start, want, wantTrips, memories, pictures, pending, error };
}
