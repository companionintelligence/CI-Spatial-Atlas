import { spanKey, type MemorySpan } from '@companion-atlas/story';
import { isDrawingId } from '../authoring/store.js';
import type { FileName, FileNames } from '../interop/fileNames.js';
import { CORRECTED_METRES, haversineMetres } from '../location/logic.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import { SCENE_ID_PREFIX } from '../scenes/model.js';
import { OWN_MAP } from '../story/localStory.js';
import { fingerprint } from '../story/resume.js';
import { isTravelEdit, type TravelEdit } from '../story/travelDisplay.js';
import { readCaptions, type Caption } from './captions.js';

/** What tells one memory from another, apart from its id. */
interface Look {
  title?: string;
  lat?: number;
  lon?: number;
  ms?: number;
}

/** One collected memory, as this device keeps it. */
export interface Entry {
  /** Its id in the story or the Memory. Something from an opened file has its exact name here. */
  id: string;
  caption?: string;
  /**
   * For something from an opened file: its loose name, and what it was when it was last on the map.
   * `twin` is set when something else in the file could be taken for it (`marksIn`). `guessed` is the id that it had
   * in the draft that version 0.3.4 and earlier kept for all map files. Several files can have it.
   */
  from?: Look & { name: string; twin?: boolean; guessed?: string };
}

/** What somebody collected, as this device keeps it. Travel is between the ids of entries. */
export interface Book {
  title: string;
  entries: readonly Entry[];
  travel: readonly TravelEdit[];
  /** The Companion has written the texts of this set. Any change to the set ends that. */
  curated: boolean;
  /**
   * The trips and days that stops came from, all at once (see `useJourneys.ts`), with those stops. Their memories are
   * read again each time the Memory opens, because the globe need not have them: it loads only the newest. Only when
   * there are any, so that a scrapbook without them is kept as it was before.
   */
  spans?: readonly BookSpan[];
  /**
   * What came from the drafts of version 0.3.4 and earlier, with a mark of what was written there. Each comes
   * once, so what was taken out stays out, and once more after somebody wrote something else there.
   */
  joined: Readonly<Record<string, string>>;
}

/** The same with the ids that the memories have on the map. Those that are not there are left out. The ways to them are still in `travel`, and have no effect. */
export interface ScrapbookDraft {
  title: string;
  memoryIds: string[];
  captions: Caption[];
  travel: TravelEdit[];
  curated: boolean;
}

/** Something collected that is not on the map now, with all that is known of it here. */
export interface Away {
  id: string;
  title?: string;
  words?: string;
}

/** What the map has now. */
export interface OnMap {
  memories: readonly (Pick<AtlasMemory, 'id' | 'timeMs' | 'undated'> & Partial<Pick<AtlasMemory, 'title' | 'lat' | 'lon'>>)[];
  /** The scenes that stand for places, by the ids of those. */
  covered: ReadonlyMap<string, string>;
  names: FileNames;
  /** The stories whose drafts from version 0.3.4 and earlier belong here. */
  drafts: readonly string[];
}

const EMPTY: Book = { title: '', entries: [], travel: [], curated: false, joined: {} };

export const keyFor = (scope: string | null) => `atlas.scrapbook.v2:${scope}`;
/** Of version 0.3.4 and earlier. It is only read, so that going back to that version loses nothing. What somebody
 *  takes out here is still in it then, until they delete everything on the device. */
export const oldKeyFor = (scope: string | null) => `atlas.scrapbook.v1:${scope}`;

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const number = (value: unknown): number | undefined => (Number.isFinite(value) ? value as number : undefined);

function parse(key: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (value && typeof value === 'object') return value as Record<string, unknown>;
  } catch { /* A fresh draft. */ }
  return {};
}

function readEntry(value: unknown): Entry[] {
  const { id, caption, from } = (value ?? {}) as { id?: unknown; caption?: unknown; from?: Record<string, unknown> };
  if (typeof id !== 'string') return [];
  return [{
    id,
    caption: text(caption).trim() || undefined,
    from: typeof from?.name === 'string' ? {
      name: from.name, title: text(from.title) || undefined, lat: number(from.lat), lon: number(from.lon), ms: number(from.ms),
      twin: from.twin === true || undefined, guessed: text(from.guessed) || undefined,
    } : undefined,
  }];
}

export const readEntries = (value: unknown): Entry[] => [...new Map(list(value).flatMap(readEntry).map((entry) => [entry.id, entry])).values()];

/** A stop that came into the scrapbook from a trip or from some days. */
export interface SpanStop {
  /** The memory that stands for it: the entry. */
  id: string;
  /** Every memory in it, `id` too. One of them in another stop makes that the same stop. */
  members: readonly string[];
  /** The photo that a visit shows, taken during it. */
  picture?: string;
}

/** A trip or some days, with the stops that came from them and are in the scrapbook still. */
export interface BookSpan extends MemorySpan {
  stops: readonly SpanStop[];
}

const ids = (value: unknown): string[] => [...new Set(list(value).filter((id): id is string => typeof id === 'string' && !!id))];

function readStop(value: unknown): SpanStop[] {
  const { id, members, picture } = (value ?? {}) as Record<string, unknown>;
  if (typeof id !== 'string' || !id) return [];
  return [{ id, members: [...new Set([id, ...ids(members)])], ...(typeof picture === 'string' && picture ? { picture } : {}) }];
}

/** The spans that can be read, each once, with the stops that can be read. One without a stop is none. */
export function readSpans(value: unknown): BookSpan[] {
  let spans: readonly BookSpan[] = [];
  for (const one of list(value)) {
    const { start, end, stops } = (one ?? {}) as Record<string, unknown>;
    try {
      const span = { start: text(start), end: text(end) };
      spanKey(span);
      spans = withSpans(spans, [{ ...span, stops: list(stops).flatMap(readStop) }]);
    } catch { /* Not a span. */ }
  }
  return spans.filter(({ stops }) => stops.length);
}

/** The spans of a book: none are not written down. */
export const spansField = (spans: readonly BookSpan[] | undefined): Pick<Book, 'spans'> => (spans?.length ? { spans } : {});

/** Both sets of spans, each once, with the stops of both. The first one's when there is nothing to add. */
export function withSpans(spans: readonly BookSpan[], more: readonly BookSpan[]): readonly BookSpan[] {
  let all = spans;
  for (const span of more) {
    const at = all.findIndex((one) => spanKey(one) === spanKey(span));
    const was = all[at];
    if (!was) { all = [...all, span]; continue; }
    const known = new Set(was.stops.map(({ id }) => id));
    const added = span.stops.filter(({ id }) => !known.has(id));
    if (added.length) all = all.map((one, i) => (i === at ? { ...one, stops: [...one.stops, ...added] } : one));
  }
  return all;
}

/** Only the stops that are still entries, in only the spans that have any. The same array when all are. */
export function liveSpans(spans: readonly BookSpan[] | undefined, entries: readonly Entry[]): readonly BookSpan[] {
  if (!spans?.length) return [];
  const kept = new Set(entries.map(({ id }) => id));
  const live = spans.map((span) => {
    const stops = span.stops.filter(({ id }) => kept.has(id));
    return stops.length === span.stops.length ? span : { ...span, stops };
  }).filter(({ stops }) => stops.length);
  return live.length === spans.length && live.every((span, i) => span === spans[i]) ? spans : live;
}

/**
 * The stops of a journey that are not in the scrapbook yet. One is there when any memory in it is an entry, or in a
 * stop that an earlier trip or range brought: a read over other days can make another of its memories stand for it.
 */
export function freshStops<Stop extends { id: string; memberIds: readonly string[] }>(book: Book, stops: readonly Stop[]): Stop[] {
  const known = new Set(book.entries.map(({ id }) => id));
  for (const span of liveSpans(book.spans, book.entries)) for (const stop of span.stops) for (const id of stop.members) known.add(id);
  return stops.filter(({ memberIds }) => {
    if (memberIds.some((id) => known.has(id))) return false;
    for (const id of memberIds) known.add(id);
    return true;
  });
}

export function readBook(scope: string | null): Book {
  const { title, entries, travel, curated, spans, joined } = scope ? parse(keyFor(scope)) : {};
  return {
    title: text(title),
    entries: readEntries(entries),
    travel: list(travel).filter(isTravelEdit),
    curated: curated === true,
    ...spansField(readSpans(spans)),
    joined: Object.fromEntries(Object.entries((joined ?? {}) as object).filter(([, mark]) => typeof mark === 'string')),
  };
}

/** A draft of version 0.3.4 and earlier as it is, without a map to find its memories on. */
export function readOlder(scope: string): Book {
  const { title, memoryIds, captions, travel, curated } = parse(oldKeyFor(scope));
  const ids = [...new Set(list(memoryIds).filter((id) => typeof id === 'string'))];
  const words = new Map(readCaptions(captions, ids).map((caption) => [caption.id, caption.text]));
  return {
    ...EMPTY, title: text(title), entries: ids.map((id) => ({ id, caption: words.get(id) })),
    travel: list(travel).filter(isTravelEdit), curated: curated === true,
  };
}

const lookOf = ({ title, lat, lon, timeMs, undated }: OnMap['memories'][number]): Look =>
  // A memory without a name is called after its number on the map.
  ({ title: title && !/^Memory \d+$/.test(title) ? title : undefined, lat, lon, ms: undated ? undefined : timeMs });

/** Undefined when that is not known of both, like the date below. */
function metresApart({ lat, lon }: Look, to: Look): number | undefined {
  if (lat == null || lon == null || to.lat == null || to.lon == null) return undefined;
  return haversineMetres({ lat, lon }, { lat: to.lat, lon: to.lon });
}
const sameDate = (a: Look, b: Look): boolean | undefined => (a.ms == null || b.ms == null ? undefined : a.ms === b.ms);

/** Whatever its name: another file, or a Memory that the file went to, has the same thing. */
function alike(a: Look, b: Look): boolean {
  const date = sameDate(a, b);
  if (a.title !== b.title || date === false) return false;
  const metres = metresApart(a, b);
  return !(metres! > 1) && [a.title, date, metres !== undefined].filter(Boolean).length > 1;
}

/** Whether the name is only a number: the place has no id in its file, or somebody counted there. A long number is an id. */
const isCounted = ({ loose }: FileName): boolean => /[/._-]\d{1,6}$/.test(loose);

/**
 * Whether what has that name now can be the same thing, after somebody changed something about it.
 *
 * What the file itself calls the same is the same, unless nothing else about it is. A number can mean the
 * place beside it by now, or somewhere else altogether in another file that is called the same.
 *
 * @param alone Nothing else on the map has that title.
 */
function changed(was: Look, is: Look, counted: boolean, alone: boolean): boolean {
  const metres = metresApart(was, is);
  const near = metres === undefined ? undefined : metres <= CORRECTED_METRES;
  const date = sameDate(was, is);
  const title = was.title && is.title ? was.title === is.title : undefined;
  if (!counted) return title || date || near || (title ?? date ?? near) === undefined;
  // A file for each day has the same home in all, under the same number.
  if (date === false) return false;
  return metres! <= (date ? CORRECTED_METRES : 1) || (!!title && alone && (date || near !== false));
}

/**
 * What tells a thing from all others in its file, also when somebody changed one thing about it: where it is, or its
 * title, at its moment. Without a date a title says too little: a city has many cafes.
 */
const marksIn = (file: string, { title, lat, lon, ms }: Look): string[] => [
  ...(lat == null || lon == null ? [] : [`${file}/\n${ms}\n${lat.toFixed(5)} ${lon.toFixed(5)}`]),
  ...(title && ms !== undefined ? [`${file}/\n${ms}\n${title}`] : []),
];

/** What `make` made of the same thing before. */
function remembered<K extends object, V>(make: (key: K) => V): (key: K) => V {
  const made = new WeakMap<K, V>();
  return (key) => {
    if (!made.has(key)) made.set(key, make(key));
    return made.get(key)!;
  };
}

/** Finds the memory that has an id on the map, or that stands for what has it. */
const locate = remembered(({ memories, covered }: OnMap): ((id?: string) => OnMap['memories'][number] | undefined) => {
  const byId = new Map(memories.map((memory) => [memory.id, memory]));
  return (id = '') => byId.get(id) ?? byId.get(covered.get(id) ?? '');
});

/** What the memories on a map look like, in lists: a large map takes long to go through for each entry. */
const looksOn = remembered(({ memories, names }: OnMap) => {
  const lists = new Map<string, { id: string; look: Look }[]>();
  const files = new Set<string>();
  for (const memory of memories) {
    const look = lookOf(memory);
    const { title = '', ms = 'no date' } = look;
    const file = names.of.get(memory.id)?.file;
    if (file !== undefined) files.add(file);
    for (const key of [`${title}`, `${title}\n${ms}`, ...(file === undefined ? [] : marksIn(file, look))]) {
      const list = lists.get(key);
      if (list) list.push({ id: memory.id, look });
      else lists.set(key, [{ id: memory.id, look }]);
    }
  }
  const of = (key: string) => lists.get(key) ?? [];
  return {
    called: (title = '') => of(title),
    /** All that can be alike. */
    near: ({ title = '', ms }: Look) => (ms !== undefined ? [...of(`${title}\n${ms}`), ...of(`${title}\nno date`)] : title ? of(title) : []),
    /** What has each of its marks in that file. */
    marked: (file: string, look: Look) => marksIn(file, look).map(of),
    /** The file that it is from, if that is open. */
    fileOf: ({ name }: NonNullable<Entry['from']>) => [...files].find((file) => name.startsWith(`${file}/`)),
  };
});

const find = remembered((map: OnMap) => remembered((entries: Book['entries']): ReadonlyMap<string, string> => {
  const on = new Map<string, string>();
  if (!entries.length) return on;

  const at = locate(map);
  const looks = looksOn(map);
  const { ids, of, under } = map.names;
  const unsure: { id: string; from: NonNullable<Entry['from']>; there?: OnMap['memories'][number] }[] = [];
  for (const { id, from } of entries) {
    // What is from no file is in the story or the Memory below them, or was made here. A file can call something else the same.
    const here = at(from || under.has(id) ? ids.get(id) ?? id : of.has(id) && !isMade(id) ? undefined : id);
    if (here) on.set(id, here.id);
    if (here || !from) continue;
    const there = at(ids.get(from.name));
    const same = there && alike(from, lookOf(there)) ? there : looks.near(from).find(({ look }) => alike(from, look));
    if (same) on.set(id, same.id);
    else unsure.push({ id, from, there });
  }
  let found = new Set(on.values());
  const left = unsure.filter(({ id, from }) => {
    const file = looks.fileOf(from);
    const [one, ...others] = new Set(file === undefined || from.twin ? [] : looks.marked(file, from).flat().map((memory) => memory.id));
    if (one === undefined || others.length || found.has(one)) return true;
    on.set(id, one);
    return false;
  });
  found = new Set(on.values());
  for (const { id, from, there } of left) {
    const name = of.get(ids.get(from.name) ?? '');
    const alone = looks.called(from.title).length === 1;
    const now = there && changed(from, lookOf(there), !name || isCounted(name), alone) ? there
      // Another file can have what it is about under the same id.
      : from.guessed && looks.fileOf(from) === undefined ? at(ids.get(from.guessed) ?? from.guessed) : undefined;
    if (now && !found.has(now.id)) on.set(id, now.id);
  }
  return on;
}));

/** The ids that the entries have on the map now. What is not there is left out. Before there is a map, everything goes by its own id. */
export const placed = ({ entries }: Pick<Book, 'entries'>, map?: OnMap): ReadonlyMap<string, string> =>
  map ? find(map)(entries) : new Map(entries.map(({ id }) => [id, id]));

/** What to keep of something from an opened file, to find it again. */
function lookIn(map: OnMap, { file, loose }: FileName, memory: OnMap['memories'][number]): NonNullable<Entry['from']> {
  const look = lookOf(memory);
  return { name: loose, ...look, twin: looksOn(map).marked(file, look).some((list) => list.some(({ id }) => id !== memory.id)) || undefined };
}

/** What to keep of a memory that has this id on the map. */
export function entryFor(id: string, map?: OnMap): Entry {
  const name = map?.names.of.get(id);
  if (!name) return { id };
  const memory = locate(map!)(id);
  return { id: name.exact, from: memory ? lookIn(map!, name, memory) : { name: name.loose } };
}

/** The entries that are this memory on the map. Two can be, such as a place and the scene that stands for it by now. */
export const entriesOf = (book: Book, on: ReadonlyMap<string, string>, id: string): Entry[] =>
  book.entries.filter((entry) => on.get(entry.id) === id);

/** Both texts, the second under the first. One of them if it has the other already. */
function together(a = '', b = ''): string {
  const has = (one: string, other: string) => `\n${one}\n`.includes(`\n${other}\n`);
  return !b || has(a, b) ? a : !a || has(b, a) ? b : `${a}\n${b}`;
}

/** The book with all that is in another draft. A memory in both has the words of both. */
export function withDraft(book: Book, draft: Book): Book {
  const entries = new Map(book.entries.map((entry) => [entry.id, entry]));
  for (const entry of draft.entries) {
    const mine = entries.get(entry.id);
    entries.set(entry.id, mine ? { ...mine, caption: together(mine.caption, entry.caption) || undefined } : entry);
  }
  const chosen = new Set(book.travel.map(({ fromId, toId }) => `${fromId} > ${toId}`));
  return {
    title: book.title.includes(draft.title) ? book.title : [book.title, draft.title].filter(Boolean).join(', '),
    entries: [...entries.values()],
    travel: [...book.travel, ...draft.travel.filter(({ fromId, toId }) => !chosen.has(`${fromId} > ${toId}`))],
    curated: !book.entries.length && draft.curated,
    ...spansField(withSpans(book.spans ?? [], draft.spans ?? [])),
    joined: book.joined,
  };
}

export function shown(book: Book, on: ReadonlyMap<string, string>): ScrapbookDraft {
  const words = new Map<string, string>();
  for (const { id, caption } of book.entries) {
    const memory = on.get(id);
    if (memory !== undefined) words.set(memory, together(words.get(memory), caption));
  }
  return {
    title: book.title,
    memoryIds: [...words.keys()],
    captions: [...words].flatMap(([id, words]) => (words ? [{ id, text: words }] : [])),
    travel: book.travel.map((edit) => ({ ...edit, fromId: on.get(edit.fromId) ?? edit.fromId, toId: on.get(edit.toId) ?? edit.toId })),
    curated: book.curated,
  };
}

/** The book with these words for a memory on the map, in place of all that is shown there. */
export function withCaption(book: Book, id: string, caption: string | undefined, map?: OnMap): Book {
  const mine = entriesOf(book, placed(book, map), id);
  const own = entryFor(id, map);
  const main = mine.find((entry) => entry.id === own.id) ?? mine[0];
  // A guess ends here: they wrote it about what they see.
  const now = !main || main.from?.guessed ? own : main;
  const idNow = (one: string) => (one === main?.id ? now.id : one);
  return {
    ...book, curated: false,
    entries: main
      ? book.entries.map((entry) => (entry === main ? { ...now, caption } : mine.includes(entry) ? { ...entry, caption: undefined } : entry))
      : caption ? [...book.entries, { ...now, caption }] : book.entries,
    travel: book.travel.map((edit) => ({ ...edit, fromId: idNow(edit.fromId), toId: idNow(edit.toId) })),
  };
}

/**
 * The book with what its things are now, where a newer version of their file is open: the next one is compared with
 * this one. Only when the map changes, or somebody changes the book. Two windows with different files would otherwise go
 * on writing.
 */
export function upToDate<Kept extends Pick<Book, 'entries'>>(book: Kept, map?: OnMap): Kept {
  if (!map) return book;
  const { of, ids } = map.names;
  const on = placed(book, map);
  const entries = book.entries.map((entry) => {
    const memory = locate(map)(on.get(entry.id));
    const name = of.get(memory?.id ?? '');
    // A scene can stand for a place, and has a name of its own. So has the same place in another file.
    if (!name || !entry.from?.name.startsWith(`${name.file}/`)
      || map.covered.has(ids.get(entry.id) ?? ids.get(entry.from.name) ?? '')) return entry;
    const from = { ...lookIn(map, name, memory!), guessed: entry.from.guessed };
    return JSON.stringify(from) === JSON.stringify(entry.from) ? entry : { ...entry, from };
  });
  return entries.some((entry, i) => entry !== book.entries[i]) ? { ...book, entries } : book;
}

/** What version 0.3.4 and earlier kept for one story. */
interface Older {
  ids: readonly string[];
  title: string;
  words: ReadonlyMap<string, string>;
  /** The last choice for each way, by a name that `joined` can have. */
  ways: ReadonlyMap<string, TravelEdit>;
  curated: boolean;
  /** The id that this one has on the map now. */
  idNow: (id: string) => string | undefined;
  /** What to keep of it from now on. */
  entry: (id: string) => Entry;
  /** As `joined` has an id or a way of this draft, and '' for its title. */
  nameOf: (id: string) => string;
}

/** Drawn here, or a scene that somebody made here. It is in no file, unless they exported it. */
const isMade = (id: string): boolean => isDrawingId(id) || id.startsWith(SCENE_ID_PREFIX);

const mark = (words = '') => (words ? fingerprint(words) : '');

/** The drafts that belong to this book. Every story had one, under its id. */
function oldDrafts(scope: string, map: OnMap): Older[] {
  const { of, ids: named, then, stories, under } = map.names;
  return [...new Set([scope, ...map.drafts])].map((from) => {
    const kept = parse(oldKeyFor(from));
    const ids = [...new Set(list(kept.memoryIds).filter((id) => typeof id === 'string'))];
    const inStory = (id: string) => (from === scope ? undefined : named.get(`${from}/${id}`));
    // What the story or the Memory below the files has itself comes first: the draft is about that one.
    // A newer version of a story can be without it. Another story has something else under that id.
    const idNow = (id: string) => (under.has(id) ? named.get(id) ?? id
      : inStory(id) ?? (from !== scope && stories.includes(from) && !isMade(id) ? undefined : then.get(id) ?? id));
    return {
      ids, title: text(kept.title), curated: kept.curated === true,
      words: new Map(readCaptions(kept.captions, ids).map((caption) => [caption.id, caption.text])),
      ways: new Map(list(kept.travel).filter(isTravelEdit).map((edit) => [`${edit.fromId} > ${edit.toId}`, edit])),
      idNow,
      entry: (id) => {
        if (under.has(id)) return { id };
        const now = entryFor(idNow(id)!, map);
        // In a story it has a name of its own. In a map file that is often only a number.
        return now.from && of.get(idNow(id)!)?.inStory === undefined ? { ...now, from: { ...now.from, guessed: id } } : now;
      },
      nameOf: (id) => `${from}/${id}`,
    };
  });
}

const marksOf = ({ ids, title, words, ways, nameOf }: Older): Record<string, string> => Object.fromEntries([
  [nameOf(''), mark(title)],
  ...ids.map((id) => [nameOf(id), mark(words.get(id))]),
  ...[...ways].map(([way, { mode }]) => [nameOf(way), mode]),
]);

/** The book together with what version 0.3.4 and earlier kept of the memories on this map. The same object when there is nothing to add. */
export function withOlder(book: Book, scope: string | null, map?: OnMap): Book {
  if (!scope || !map) return book;
  const at = locate(map);
  let all = book;
  for (const old of oldDrafts(scope, map)) {
    const { joined } = all;
    const { ids, title, words, ways, idNow, nameOf } = old;
    const marks = marksOf(old);
    const isNew = (id: string) => {
      const name = nameOf(id);
      return !(name in joined) || (marks[name] !== '' && marks[name] !== joined[name]);
    };
    /** Whether it is what came from there, so that what is there now takes its place. */
    const came = (id: string, now: string) => mark(now) === joined[nameOf(id)];

    const memoryOf = new Map(ids.flatMap((id) => {
      const memory = at(idNow(id));
      return memory ? [[id, memory] as const] : [];
    }));
    const waits = new Set(ids.filter((id) => !memoryOf.has(id)));
    const news = [...memoryOf.keys()].filter(isNew);
    const newWays = [...ways].filter(([way, { fromId, toId }]) => isNew(way) && !waits.has(fromId) && !waits.has(toId));
    const hasTitle = title !== '' && isNew('');
    if (!news.length && !newWays.length && !hasTitle) continue;

    const entries = [...all.entries];
    const on = placed(all, map);
    /** By memory, where its entry is in the list. */
    const indexOf = new Map<string, number>();
    entries.forEach(({ id }, i) => {
      const memory = on.get(id);
      if (memory !== undefined && !indexOf.has(memory)) indexOf.set(memory, i);
    });
    for (const id of news) {
      const memory = memoryOf.get(id)!;
      const theirs = words.get(id);
      const i = indexOf.get(memory.id);
      if (i === undefined) {
        indexOf.set(memory.id, entries.push({ ...old.entry(id), caption: theirs }) - 1);
      } else if (theirs) {
        const { caption = '' } = entries[i]!;
        entries[i] = { ...entries[i]!, caption: caption && came(id, caption) ? theirs : together(caption, theirs) };
      }
    }

    const keptAs = (id: string) => entries[indexOf.get(memoryOf.get(id)?.id ?? '') ?? -1]?.id ?? id;
    let { travel } = all;
    for (const [way, edit] of newWays) {
      const [fromId, toId] = [keptAs(edit.fromId), keptAs(edit.toId)];
      const same = (one: TravelEdit) => one.fromId === fromId && one.toId === toId;
      const mine = travel.find(same);
      if (!mine || mine.mode === joined[nameOf(way)]) travel = [...travel.filter((one) => !same(one)), { ...edit, fromId, toId }];
    }

    const first = !all.entries.length && !Object.keys(joined).length;
    all = {
      title: hasTitle && (!all.title || came('', all.title)) ? title : all.title,
      entries,
      travel,
      curated: first ? old.curated && !waits.size : all.curated && !news.length,
      ...spansField(all.spans),
      joined: { ...joined, ...Object.fromEntries([...(hasTitle ? [''] : []), ...news, ...newWays.map(([way]) => way)].map((id) => [nameOf(id), marks[nameOf(id)]!])) },
    };
  }
  return all;
}

/** What is in files that are not open, or that changed too much for it to be found again. */
export const away = ({ entries }: Book, on: ReadonlyMap<string, string>): Away[] =>
  entries.flatMap(({ id, caption, from }) => (from && !on.has(id)
    // The name of its file says which one to open.
    ? [{ id, title: from.title ?? from.name.slice(0, from.name.lastIndexOf('/')), words: caption }] : []));

/** The same in the drafts from then, which know no titles. Only somebody's own map is made of files. */
export function waiting({ joined }: Book, scope: string | null, map?: OnMap): Away[] {
  if (scope !== OWN_MAP || !map) return [];
  const all = new Map<string, Away>();
  for (const { ids, words, nameOf } of oldDrafts(scope, map)) {
    for (const id of ids) {
      // What somebody made here and deleted since was in no file.
      if (nameOf(id) in joined || (isMade(id) && !words.get(id))) continue;
      all.set(id, { id, words: together(all.get(id)?.words, words.get(id)) || undefined });
    }
  }
  return [...all.values()];
}

/** Without what is not on the map. Nothing of the drafts from then comes back. */
export function withoutAway(book: Book, scope: string | null, map?: OnMap): Book {
  const gone = new Set(away(book, placed(book, map)).map(({ id }) => id));
  return {
    ...book,
    entries: book.entries.filter(({ id }) => !gone.has(id)),
    travel: book.travel.filter(({ fromId, toId }) => !gone.has(fromId) && !gone.has(toId)),
    joined: Object.assign({}, book.joined, ...(scope && map ? oldDrafts(scope, map).map(marksOf) : [])),
  };
}

/**
 * Without what is on the map. What is in files that are not open stays, and the scrapbook goes on listing it. Once
 * there is nothing else, it goes too.
 *
 * @param stops The journey has scenes as well, which are not in the book.
 */
export function cleared(book: Book, scope: string | null, map: OnMap | undefined, stops: boolean): Book {
  const on = placed(book, map);
  const entries = book.entries.filter(({ id, from }) => from && !on.has(id));
  const left = new Set(entries.map(({ id }) => id));
  const travel = book.travel.filter(({ fromId, toId }) => left.has(fromId) && left.has(toId));
  if (stops || book.title || entries.length < book.entries.length) return { ...EMPTY, entries, travel, joined: book.joined };
  return withoutAway(book, scope, map);
}
