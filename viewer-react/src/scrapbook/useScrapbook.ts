import { readCaptions, maxCaptionLength, type Caption } from './captions.js';
import { useOtherWindows } from '../story/otherWindows.js';
import { isTravelEdit, type TravelEdit, type TravelChoice } from '../story/travelDisplay.js';
import { useCallback, useEffect, useRef, useState } from 'react';

export interface ScrapbookDraft {
  title: string;
  memoryIds: string[];
  /** The Companion has curated this set (narratives + agent provenance). Reset
   *  whenever the set changes, since the curation was written for the old one. */
  curated: boolean;
  travel?: TravelEdit[];
  captions?: Caption[];
}

const PREFIX = 'atlas.scrapbook.v1';
const EMPTY: ScrapbookDraft = { title: '', memoryIds: [], curated: false };

const keyFor = (scope: string | null) => (scope ? `${PREFIX}:${scope}` : PREFIX);

function read(scope: string | null, before?: string): ScrapbookDraft {
  try {
    const raw = localStorage.getItem(keyFor(scope)) ?? (before ? localStorage.getItem(keyFor(before)) : null);
    if (raw) {
      const p = JSON.parse(raw) as Partial<ScrapbookDraft>;
      // Tolerate hand-edited / older drafts without trusting their shape.
      const memoryIds = Array.isArray(p.memoryIds) ? p.memoryIds.filter((x): x is string => typeof x === 'string') : [];
      return {
        title: typeof p.title === 'string' ? p.title : '',
        memoryIds, captions: readCaptions(p.captions, memoryIds),
        curated: p.curated === true,
        travel: Array.isArray(p.travel) ? p.travel.filter(isTravelEdit) : [],
      };
    }
  } catch { /* fresh draft */ }
  return EMPTY;
}

/**
 * The user's scrapbook draft — which memories they've collected, what the
 * journey is called, and whether the Companion has curated it.
 * Survives reloads via localStorage.
 *
 * Drafts are **scoped to the story they collect from** (`scope` = the story id).
 * Memory ids are only meaningful within one story, so a single global draft made
 * the rail badge count memories that the current story can't resolve — it
 * claimed "2 collected" over an empty scrapbook after switching to a connected
 * Companion Memory. Scoping keeps each story's draft intact and the count honest.
 *
 * @param before The scope that this draft had in an earlier version. It is read as long as `scope` has none.
 */
export function useScrapbook(scope: string | null, before?: string) {
  const owned = keyFor(scope) + (before ?? '');
  const [owner, setOwner] = useState(owned);
  const [draft, setDraft] = useState<ScrapbookDraft>(() => scope ? read(scope, before) : EMPTY);
  /** The draft as it was last read or written. It is not written again, or it could undo what another window wrote since. */
  const stored = useRef(draft);
  /** The draft before something was taken out of it, and what it was then. */
  const [taken, setTaken] = useState<{ all: boolean; from: ScrapbookDraft; left: ScrapbookDraft } | null>(null);
  const readAgain = () => {
    stored.current = scope ? read(scope, before) : EMPTY;
    setDraft(stored.current);
    setTaken(null);
  };
  // Reset before committing a new account, so the persistence effect never
  // writes the old story's notes into the next account's local draft.
  if (owner !== owned) {
    setOwner(owned);
    readAgain();
  }
  useOtherWindows(keyFor(scope), readAgain);

  useEffect(() => {
    if (!scope || draft === stored.current) return; // don't persist against the unscoped key
    stored.current = draft;
    try { localStorage.setItem(keyFor(scope), JSON.stringify(draft)); } catch { /* quota/private mode */ }
  }, [draft, scope]);

  // Changing the set invalidates any curation written for the previous set.
  const add = useCallback((id: string) => {
    setDraft((d) => (d.memoryIds.includes(id) ? d : { ...d, memoryIds: [...d.memoryIds, id], curated: false }));
  }, []);
  const takeOut = useCallback((left: ScrapbookDraft, all = false) => {
    setTaken({ all, from: draft, left });
    setDraft(left);
  }, [draft]);
  const remove = useCallback((id: string) => takeOut({ ...draft, memoryIds: draft.memoryIds.filter((x) => x !== id),
    captions: draft.captions?.filter(c => c.id !== id),
    travel: draft.travel?.filter(e => e.fromId !== id && e.toId !== id), curated: false }), [draft, takeOut]);
  const setCaption = useCallback((id: string, value: string) => {
    const text = value.trim().slice(0, maxCaptionLength);
    setDraft(d => {
      const captions = (d.captions ?? []).filter(c => c.id !== id);
      if (text) captions.push({ id, text });
      const memoryIds = !text || d.memoryIds.includes(id) ? d.memoryIds : [...d.memoryIds, id];
      return { ...d, captions, memoryIds, curated: false };
    });
  }, []);
  const setTravel = useCallback((fromId: string, toId: string, mode: TravelChoice) => {
    setDraft(d => ({
      ...d, travel: [
        ...(d.travel ?? []).filter(e => e.fromId !== fromId || e.toId !== toId),
        { fromId, toId, mode },
      ],
    }));
  }, []);
  const clear = useCallback(() => takeOut({ ...EMPTY }, true), [takeOut]);
  const setTitle = useCallback((title: string) => setDraft((d) => ({ ...d, title })), []);
  const setCurated = useCallback((curated: boolean) => setDraft((d) => ({ ...d, curated })), []);
  const has = useCallback((id: string) => draft.memoryIds.includes(id), [draft.memoryIds]);

  return {
    draft, add, remove, clear, setTravel, setCaption, setTitle, setCurated, has,
    /** Puts back what `remove`, or `clear` for all, took out last. Only until the next change, which it would undo as well. */
    undo: taken?.left === draft ? { all: taken.all, run: () => setDraft(taken.from) } : undefined,
    count: draft.memoryIds.length,
  };
}
