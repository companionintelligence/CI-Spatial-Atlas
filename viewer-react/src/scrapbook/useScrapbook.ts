import { readCaptions, maxCaptionLength, type Caption } from './captions.js';
import { useOtherWindows } from '../story/otherWindows.js';
import { isTravelEdit, type TravelEdit, type TravelChoice } from '../story/travelDisplay.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface ScrapbookDraft {
  title: string;
  memoryIds: string[];
  /** The Companion has curated this set (narratives + agent provenance). Reset
   *  whenever the set changes, since the curation was written for the old one. */
  curated: boolean;
  travel?: TravelEdit[];
  captions?: Caption[];
  /** The earlier drafts that are part of this one by now. Each joins once, so what was taken out stays out. */
  joined?: string[];
}

/** Ids by what they were before. */
type NewIds = ReadonlyMap<string, string>;

/** What version 0.3.4 and earlier did in another way. The same object as long as nothing in it changes. */
export interface Earlier {
  /** The ids that places from map files had. */
  ids: NewIds;
  /** The drafts that belong to this one, with the ids that changed. Every story file had one, under the id of the story. */
  drafts: readonly { scope: string; ids: NewIds }[];
}
const NOTHING: Earlier = { ids: new Map(), drafts: [] };

const PREFIX = 'atlas.scrapbook.v1';
const EMPTY: ScrapbookDraft = { title: '', memoryIds: [], curated: false };

const keyFor = (scope: string | null) => (scope ? `${PREFIX}:${scope}` : PREFIX);

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((x) => typeof x === 'string') : [];

function read(scope: string | null): ScrapbookDraft {
  try {
    const raw = scope && localStorage.getItem(keyFor(scope));
    if (raw) {
      const p = JSON.parse(raw) as Partial<ScrapbookDraft>;
      // Tolerate hand-edited / older drafts without trusting their shape.
      const memoryIds = strings(p.memoryIds);
      return {
        title: typeof p.title === 'string' ? p.title : '',
        memoryIds, captions: readCaptions(p.captions, memoryIds),
        curated: p.curated === true,
        travel: Array.isArray(p.travel) ? p.travel.filter(isTravelEdit) : [],
        joined: strings(p.joined),
      };
    }
  } catch { /* fresh draft */ }
  return EMPTY;
}

/** The draft with the new ids of what is in it. The same object when it has none of them. */
function renamed(draft: ScrapbookDraft, ids: NewIds): ScrapbookDraft {
  if (!draft.memoryIds.some((id) => ids.has(id))) return draft;
  const now = (id: string) => ids.get(id) ?? id;
  const memoryIds = [...new Set(draft.memoryIds.map(now))];
  return {
    ...draft, memoryIds,
    // Of two for one place, the last was written last.
    captions: [...new Map(draft.captions?.map(({ id, text }) => [now(id), text]))].map(([id, text]) => ({ id, text })),
    travel: draft.travel?.map((edit) => ({ ...edit, fromId: now(edit.fromId), toId: now(edit.toId) })),
  };
}

/** The draft together with what an earlier version kept of it. The same object when there is nothing to add. */
function withEarlier(draft: ScrapbookDraft, { ids, drafts }: Earlier): ScrapbookDraft {
  let all = renamed(draft, ids);
  for (const { scope, ids: changed } of drafts) {
    const left = all.joined?.includes(scope) ? EMPTY : renamed(read(scope), changed);
    if (!left.memoryIds.length) continue;
    const memoryIds = [...new Set([...all.memoryIds, ...left.memoryIds])];
    all = {
      title: all.title || left.title,
      memoryIds,
      captions: readCaptions([...all.captions ?? [], ...left.captions ?? []], memoryIds),
      travel: [...left.travel ?? [], ...all.travel ?? []],
      curated: !all.memoryIds.length && left.curated,
      joined: [...all.joined ?? [], scope],
    };
  }
  return all;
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
 */
export function useScrapbook(scope: string | null, earlier: Earlier = NOTHING) {
  const [owner, setOwner] = useState(scope);
  const [kept, setKept] = useState(() => read(scope));
  /** The draft as it was last read or written. It is not written again, or it could undo what another window wrote since. */
  const stored = useRef(kept);
  /** What an earlier version left is only written with the next change, so that going back to that version loses nothing. */
  const draft = useMemo(() => withEarlier(kept, earlier), [kept, earlier]);
  const setDraft = useCallback((change: (draft: ScrapbookDraft) => ScrapbookDraft) => {
    setKept((d) => {
      const before = withEarlier(d, earlier);
      const after = change(before);
      return after === before ? d : after;
    });
  }, [earlier]);
  /** The draft before something was taken out of it, and what it was then. */
  const [taken, setTaken] = useState<{ all: boolean; from: ScrapbookDraft; left: ScrapbookDraft } | null>(null);
  const readAgain = () => {
    stored.current = read(scope);
    setKept(stored.current);
    setTaken(null);
  };
  // Reset before committing a new account, so the persistence effect never
  // writes the old story's notes into the next account's local draft.
  if (owner !== scope) {
    setOwner(scope);
    readAgain();
  }
  useOtherWindows(keyFor(scope), readAgain);

  useEffect(() => {
    if (!scope || kept === stored.current) return; // don't persist against the unscoped key
    stored.current = kept;
    try { localStorage.setItem(keyFor(scope), JSON.stringify(kept)); } catch { /* quota/private mode */ }
  }, [kept, scope]);

  // Changing the set invalidates any curation written for the previous set.
  const add = useCallback((id: string) => {
    setDraft((d) => (d.memoryIds.includes(id) ? d : { ...d, memoryIds: [...d.memoryIds, id], curated: false }));
  }, [setDraft]);
  const takeOut = useCallback((left: ScrapbookDraft, all = false) => {
    setTaken({ all, from: draft, left });
    setKept(left);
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
  }, [setDraft]);
  const setTravel = useCallback((fromId: string, toId: string, mode: TravelChoice) => {
    setDraft(d => ({
      ...d, travel: [
        ...(d.travel ?? []).filter(e => e.fromId !== fromId || e.toId !== toId),
        { fromId, toId, mode },
      ],
    }));
  }, [setDraft]);
  const clear = useCallback(() => takeOut({ ...EMPTY, joined: draft.joined }, true), [draft.joined, takeOut]);
  const setTitle = useCallback((title: string) => setDraft((d) => ({ ...d, title })), [setDraft]);
  const setCurated = useCallback((curated: boolean) => setDraft((d) => ({ ...d, curated })), [setDraft]);
  const has = useCallback((id: string) => draft.memoryIds.includes(id), [draft.memoryIds]);

  return {
    draft, add, remove, clear, setTravel, setCaption, setTitle, setCurated, has,
    /** Puts back what `remove`, or `clear` for all, took out last. Only until the next change, which it would undo as well. */
    undo: taken?.left === draft ? { all: taken.all, run: () => setKept(taken.from) } : undefined,
    count: draft.memoryIds.length,
  };
}
