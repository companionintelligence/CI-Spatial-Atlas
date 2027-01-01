import { useEffect, useRef, useState } from 'react';
import type { RecordedLeg } from '@companion-atlas/story';
import { fetchRecordedLegs, type MemorySource } from '../memory/client.js';
import { askable, legKey, windowOf } from './recordedRoutes.js';
import type { TravelLeg } from './travel.js';

const NONE: ReadonlyMap<string, RecordedLeg> = new Map();

/**
 * The recorded way and mode of each leg of a journey, by `legKey`, as Memory's location history has
 * them. Each leg is asked for once for as long as the connection stays the same, ten legs a request,
 * so a journey of 200 stops takes 20 requests and the next stop one more. A Memory that does not
 * answer, or has no `positionTrack`, is not asked again: the legs keep their estimates.
 */
export function useRecordedRoutes(memory: MemorySource | null, legs: readonly TravelLeg[]): ReadonlyMap<string, RecordedLeg> {
  const [routes, setRoutes] = useState(NONE);
  const asked = useRef({ memory, known: new Map<string, RecordedLeg | null>(), waiting: new Set<string>(), failed: false });
  const stop = useRef(new AbortController());

  // A new connection starts over. What the last one was still asking is dropped.
  useEffect(() => {
    asked.current = { memory, known: new Map(), waiting: new Set(), failed: false };
    setRoutes(NONE);
    const controller = new AbortController();
    stop.current = controller;
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [memory?.url, memory?.token, memory?.apiKey, memory?.historyScope, memory?.startTime, memory?.endTime, memory?.bbox]);

  useEffect(() => {
    const state = asked.current;
    if (!state.memory || state.failed) return;
    const wanted = legs.filter((leg) => askable(leg) && !state.known.has(legKey(leg)) && !state.waiting.has(legKey(leg)));
    if (!wanted.length) return;
    const keys = wanted.map(legKey);
    for (const key of keys) state.waiting.add(key);
    const signal = stop.current.signal;
    void fetchRecordedLegs(state.memory, wanted.map(windowOf), { signal }).then(({ legs: found, error }) => {
      for (const key of keys) state.waiting.delete(key);
      if (signal.aborted || state !== asked.current) return;
      if (error) state.failed = true;
      found.forEach((route, i) => { if (route !== undefined) state.known.set(keys[i]!, route); });
      if (found.some((route) => route)) {
        setRoutes(new Map([...state.known].flatMap(([key, route]) => (route ? [[key, route] as const] : []))));
      }
    });
  }, [legs, memory]);

  return routes;
}
