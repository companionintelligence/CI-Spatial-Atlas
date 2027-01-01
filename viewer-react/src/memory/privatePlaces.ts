/**
 * Home and work, from the connected Companion Memory, so that what leaves Atlas goes without them.
 *
 * A journey that is downloaded or exported is a copy somebody else can open. Stops, photos and routes near
 * the person's home and work are left out of it (`sharedCopy`), unless they put them back. On the globe and in
 * the scrapbook all of it stays.
 *
 * Without a connected Memory nothing is known and nothing is left out, as before. With one that does not
 * answer, nothing leaves: the copy waits until Memory says where home and work are, or until the person
 * says to hand it out without the check.
 */
import { createContext, useCallback, useEffect, useState } from 'react';
import {
  journeyTitle, placesAnything, privatePlacesFromMemory, sharedCopy, visitDays,
  type LeftOut, type PrivatePlace, type ScrapbookEntry, type Story,
} from '@companion-atlas/story';

import { memoryGraphQL, type MemorySource } from './client.js';

export type PrivatePlacesState =
  /** No Memory to ask, or nothing in the story has a place. Nothing is left out. */
  | { s: 'off' }
  | { s: 'checking' }
  | { s: 'known'; places: PrivatePlace[] }
  /** Memory did not say. Nothing may leave until it does. */
  | { s: 'unknown'; msg: string }
  /** Memory did not say and the person chose to hand the copy out all the same. Nothing is left out. */
  | { s: 'unchecked'; msg: string };

/** A new home in Memory shows up here within this long. */
const KEEP_MS = 10 * 60_000;
const asked = new Map<string, { at: number; places: Promise<PrivatePlace[]> }>();
/**
 * How long one question to Memory may take. Without it a Memory that never answers would keep the copy
 * at "Checking" with no Try again. This answer would then be kept for `KEEP_MS`.
 */
const ASK_MS = 15_000;

function keyOf(src: MemorySource, story: Story): string {
  return [src.url, src.token ?? '', src.apiKey ?? '', src.historyScope ? 'history' : '', visitDays(story)].join('\n');
}

/**
 * Home and work from this Memory. Asked once for a while and again after a failure. The homes and
 * workplaces that Memory guessed count too, except over a `history` connection, which may not ask for them.
 */
export function askPrivatePlaces(src: MemorySource, story: Story, now = Date.now()): Promise<PrivatePlace[]> {
  const key = keyOf(src, story);
  const kept = asked.get(key);
  if (kept && now - kept.at < KEEP_MS) return kept.places;
  const places = privatePlacesFromMemory(
    (query, variables) => memoryGraphQL(src, query, variables, { signal: AbortSignal.timeout(ASK_MS) }),
    story,
    { candidates: !src.historyScope },
  );
  asked.set(key, { at: now, places });
  places.catch(() => { if (asked.get(key)?.places === places) asked.delete(key); });
  return places;
}

/** For tests: forget every answer. */
export function forgetPrivatePlaces(): void {
  asked.clear();
}

const OFF: PrivatePlacesState = { s: 'off' };
const CHECKING: PrivatePlacesState = { s: 'checking' };

/**
 * Where home and work are for this story, asked when the story is there to leave. `anyway` hands the copy
 * out without them after Memory did not say, for this story until it changes or Memory is asked again.
 */
export function usePrivatePlaces(memory: MemorySource | null, story: Story | null): {
  state: PrivatePlacesState;
  retry: () => void;
  anyway: () => void;
} {
  const [answer, setAnswer] = useState<{ key: string; state: PrivatePlacesState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [anywayFor, setAnywayFor] = useState<string | null>(null);
  const key = memory && story && placesAnything(story) ? keyOf(memory, story) : null;

  useEffect(() => {
    if (!memory || !story || !key) return;
    let cancelled = false;
    askPrivatePlaces(memory, story).then(
      (places) => { if (!cancelled) setAnswer({ key, state: { s: 'known', places } }); },
      (e: unknown) => { if (!cancelled) setAnswer({ key, state: { s: 'unknown', msg: e instanceof Error ? e.message : String(e) } }); },
    );
    return () => { cancelled = true; };
    // `key` holds what the answer depends on. The story itself changes with every edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  const retry = useCallback(() => { setAnswer(null); setAnywayFor(null); setAttempt((n) => n + 1); }, []);
  const anyway = useCallback(() => setAnywayFor(key), [key]);
  // An answer for other days, or another Memory, says nothing about this story.
  const found = !key ? OFF : answer?.key === key ? answer.state : CHECKING;
  const state: PrivatePlacesState = found.s === 'unknown' && anywayFor === key ? { s: 'unchecked', msg: found.msg } : found;
  return { state, retry, anyway };
}

export interface LeavingCopy {
  /** What may leave, or null while Memory has not said where home and work are. */
  story: Story | null;
  leftOut: LeftOut[];
  putBack: LeftOut[];
}

/** The copy of `story` that may leave, with what it left out and what was put back. */
export function leavingCopy(story: Story, state: PrivatePlacesState, putBack: readonly string[]): LeavingCopy {
  if (state.s === 'checking' || state.s === 'unknown') return { story: null, leftOut: [], putBack: [] };
  const { story: copy, leftOut, putBack: kept } = sharedCopy(story, state.s === 'known' ? state.places : [], putBack);
  return { story: copy, leftOut, putBack: kept };
}

/**
 * A journey that Atlas named after its first and last stop, such as "Home · Nov 7–8, 2026", is named again
 * after the stops that its copy has. A title that somebody wrote stays.
 */
export function withJourneyTitle(copy: LeavingCopy, story: Story, entries: readonly ScrapbookEntry[]): LeavingCopy {
  if (!copy.story || !copy.leftOut.some(({ kind }) => kind === 'stop') || story.title !== journeyTitle([...entries])) return copy;
  const gone = new Set(copy.leftOut.map(({ id }) => id));
  return { ...copy, story: { ...copy.story, title: journeyTitle(entries.filter((entry) => !gone.has(`sb-${entry.id}`))) } };
}

/** What a panel deep in the app needs to hand out a copy: the Memory to ask and what was put back. */
export interface Leaving {
  memory: MemorySource | null;
  putBack: readonly string[];
  add: (keys: readonly string[]) => void;
  remove: (keys: readonly string[]) => void;
}

export const LeavingContext = createContext<Leaving>({ memory: null, putBack: [], add: () => {}, remove: () => {} });
