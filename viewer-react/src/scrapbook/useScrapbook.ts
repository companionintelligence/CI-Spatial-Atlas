import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { JourneyStop, MemorySpan } from '@companion-atlas/story';
import { useOtherWindows } from '../story/otherWindows.js';
import type { TravelChoice } from '../story/travelDisplay.js';
import {
  away, cleared, entriesOf, entryFor, keyFor, oldKeyFor, placed, readBook, shown, upToDate, waiting, withCaption, withOlder, withoutAway,
  freshStops, liveSpans, spansField, withSpans, type Book, type BookSpan, type OnMap, type ScrapbookDraft,
} from './book.js';

/** The same empty list each time, so that nothing runs again for a scrapbook without spans. */
const NO_SPANS: readonly BookSpan[] = [];

/**
 * The user's scrapbook draft — which memories they've collected, what the
 * journey is called, and whether the Companion has curated it.
 * Survives reloads via localStorage. `book.ts` says how it is kept, and how
 * what came from a file is found again.
 *
 * Drafts are **scoped to what they collect from**: a story, a Memory, or the map
 * of this device with all the files on it. A single global draft made the rail
 * badge count memories that the current story can't resolve — it claimed
 * "2 collected" over an empty scrapbook after switching to a connected Companion
 * Memory. Scoping keeps each draft intact and the count honest.
 *
 * @param map What the memories are found on. The same object as long as nothing in it changes.
 */
export function useScrapbook(scope: string | null, map?: OnMap) {
  const [owner, setOwner] = useState(scope);
  const [kept, setKept] = useState(() => readBook(scope));
  /** The draft as it was last read or written. It is not written again, or it could undo what another window wrote since. */
  const stored = useRef(kept);
  const [notKept, setNotKept] = useState(false);
  const book = useMemo(() => withOlder(kept, scope, map), [kept, scope, map]);
  /** The book as it is now, for a change that comes after an answer from elsewhere. */
  const latest = useRef(book);
  latest.current = book;
  const on = useMemo(() => placed(book, map), [book, map]);
  const last = useRef<ScrapbookDraft>();
  /** The same object while it says the same, also when the map changes. */
  const draft = useMemo(() => {
    const now = shown(book, on);
    return last.current && JSON.stringify(last.current) === JSON.stringify(now) ? last.current : (last.current = now);
  }, [book, on]);
  const change = useCallback((edit: (book: Book) => Book) => {
    setKept((k) => {
      const before = withOlder(k, scope, map);
      const after = edit(before);
      return after === before ? k : upToDate(after, map);
    });
  }, [scope, map]);
  /** The draft before something was taken out of it, and what it was then. */
  const [taken, setTaken] = useState<{ what: 'all' | 'one' | 'several'; from: Book; left: Book } | null>(null);
  const readAgain = () => {
    stored.current = readBook(scope);
    setKept(stored.current);
    setNotKept(false);
  };
  // Reset before committing a new account, so the persistence effect never
  // writes the old story's notes into the next account's local draft.
  if (owner !== scope) {
    setOwner(scope);
    readAgain();
  }
  // Version 0.3.4 can be open in another window, and "Delete everything" takes its drafts away as well.
  useOtherWindows([keyFor(scope), ...[scope, ...(map?.drafts ?? [])].map(oldKeyFor)], readAgain);

  // What is on a new map is kept with what it is there, for the next version of its file. Version 0.3.4 and earlier
  // kept only numbers, which mean other places in that one. Not when another window wrote: it may have deleted all this.
  // A tap can come before this runs, so it starts from what is in the scrapbook by then.
  useEffect(() => { setKept((k) => upToDate(withOlder(k, scope, map), map)); }, [scope, map]);

  useEffect(() => {
    if (!scope || kept === stored.current) return; // Nothing is kept for no story.
    stored.current = kept;
    try {
      localStorage.setItem(keyFor(scope), JSON.stringify(kept));
      setNotKept(false);
    } catch { setNotKept(true); /* The storage is full, or not allowed. */ }
  }, [kept, scope]);

  // Changing the set invalidates any curation written for the previous set.
  const add = useCallback((id: string) => change((b) =>
    entriesOf(b, placed(b, map), id).length ? b : { ...b, entries: [...b.entries, entryFor(id, map)], curated: false }), [change, map]);
  /**
   * The stops of a trip or of some days, all at once, after those already here. Returns how many of them were new (see
   * `freshStops`). Their memories need not be on the map yet: the span says where to find them, also after the next
   * start. A title is only for a scrapbook without one.
   */
  const addSpan = useCallback((span: MemorySpan, stops: readonly JourneyStop[], title?: string): number => {
    const add = (b: Book): Book => {
      const fresh = freshStops(b, stops);
      if (!fresh.length) return b;
      const kept = fresh.map(({ id, memberIds, pictureId }) => ({ id, members: memberIds, ...(pictureId ? { picture: pictureId } : {}) }));
      return {
        ...b, title: b.title || title || '', entries: [...b.entries, ...fresh.map(({ id }) => entryFor(id, map))],
        spans: withSpans(liveSpans(b.spans, b.entries), [{ start: span.start, end: span.end, stops: kept }]), curated: false,
      };
    };
    change(add);
    return freshStops(latest.current, stops).length;
  }, [change, map]);
  const takeOut = useCallback((rest: Book, what: 'all' | 'one' | 'several' = 'one') => {
    // What is listed as not on the map must not come to a place that is free now.
    const { spans, ...others } = rest;
    const left = { ...others, entries: rest.entries.map((entry) =>
      entry.from?.guessed && !on.has(entry.id) ? { ...entry, from: { ...entry.from, guessed: undefined } } : entry),
      // A trip whose stops are all gone needs no reading again.
      ...spansField(liveSpans(spans, rest.entries)) };
    setTaken({ what, from: book, left });
    setKept(left);
  }, [book, on]);
  const remove = useCallback((id: string) => {
    const gone = entriesOf(book, on, id);
    const ids = [id, ...gone.map((entry) => entry.id)];
    takeOut({
      ...book, curated: false,
      entries: book.entries.filter((entry) => !gone.includes(entry)),
      travel: book.travel.filter(({ fromId, toId }) => !ids.includes(fromId) && !ids.includes(toId)),
    });
  }, [book, on, takeOut]);
  // Words can be longer than the field takes: those of two files about one place, together.
  const setCaption = useCallback((id: string, value: string) =>
    change((b) => withCaption(b, id, value.trim() || undefined, map)), [change, map]);
  const setTravel = useCallback((fromId: string, toId: string, mode: TravelChoice) => change((b) => {
    const where = placed(b, map);
    const [from, to] = [fromId, toId].map((id) => [...entriesOf(b, where, id).map((entry) => entry.id), id]);
    return {
      ...b, travel: [
        ...b.travel.filter((edit) => !from!.includes(edit.fromId) || !to!.includes(edit.toId)),
        { fromId: from![0]!, toId: to![0]!, mode },
      ],
    };
  }), [change, map]);
  const clear = useCallback((stops = false) => takeOut(cleared(book, scope, map, stops), 'all'), [book, scope, map, takeOut]);
  const setTitle = useCallback((title: string) => change((b) => ({ ...b, title })), [change]);
  const setCurated = useCallback((curated: boolean) => change((b) => ({ ...b, curated })), [change]);
  const has = useCallback((id: string) => draft.memoryIds.includes(id), [draft.memoryIds]);
  const waits = useMemo(() => waiting(book, scope, map), [book, scope, map]);
  const notHere = useMemo(() => [...away(book, on), ...waits], [book, on, waits]);
  const removeAway = useCallback(() =>
    takeOut(withoutAway(book, scope, map), notHere.length > 1 ? 'several' : 'one'), [book, scope, map, notHere, takeOut]);

  return {
    draft, add, addSpan, remove, removeAway, clear, setTravel, setCaption, setTitle, setCurated, has,
    /** Where stops came from that the map may not have (`addSpan`). */
    spans: book.spans ?? NO_SPANS,
    /** Puts back what was taken out last. Only until the next change, which it would undo as well. */
    undo: taken?.left === kept ? { what: taken.what, run: () => setKept(taken.from) } : undefined,
    /** Everything in it, also what is not on the map now. */
    count: book.entries.length + waits.length,
    /** What is not on the map, because its file is not open or has changed. */
    away: notHere,
    /** The storage did not take the last change. */
    notKept,
  };
}
