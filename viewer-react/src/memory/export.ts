/**
 * Atlas → Companion Memory: writing a story back as memory.
 *
 * The other half of `import.ts`, and the peer of the KML/GeoJSON *exporters*:
 * a `Story` — its scenes, curated narrative, media references and places —
 * written into CI-Server as events, such that re-importing reconstructs an
 * equivalent story. `saveStoryToMemory()` (client.ts) already wrote the story
 * document as one `atlas-story` event; this module makes the write a real
 * export by also placing the story's **authored media as located events** and
 * carrying its **place roster** along, and by being explicit about what the
 * mapping cannot carry.
 *
 * CI-Server has one event for each (sourceSystem, sourceId), so exporting twice
 * updates it and does not duplicate it, and one that was deleted there comes
 * back (`writeEvent`, client.ts). So does a newer version of an opened file
 * (`overMemory`). Four event shapes leave here:
 *
 *   `atlas-story`  one per story. `metadata.story` is the whole canonical
 *                  document, which is what makes the round-trip lossless for
 *                  everything CI-Server has no column for (scenes, cameras,
 *                  layers, narrative).
 *   `atlas-media`  one per authored located entity. `metadata.item` is the
 *                  canonical `Item`, so a re-import restores the media URL and
 *                  place that `createEvent` itself has no fields for.
 *   `atlas-place`  the same for an entity without a date, such as a note. It is
 *                  no memory of the day that its event has.
 *   (places)       carried inside the story event's `metadata.places` by
 *                  default; optionally *also* written as real Place rows, see
 *                  `createPlaces` — which is off by default and unverified.
 *
 * ## What is lossy, in this direction
 *
 * Stated here, in `MemoryExportResult.lossy`, and in the report — a silently
 * lossy round-trip is worse than a documented one:
 *
 * 1. **Media bytes are never uploaded.** An exported event *references* the
 *    URL the story held. A CI-Server presigned path is good for five minutes.
 *    Atlas has it signed again while it is connected to that server
 *    (freshMedia.ts); anywhere else the story has live pins and dead images.
 *    Uploading bytes needs an object-store endpoint Atlas has not been given.
 * 2. **A story collapses to one anchor point.** `createEvent` takes a single
 *    `Point`; a journey's real extent (a track, a continent of pins) survives
 *    only inside `metadata.story`, so CI-Server's own map shows the story at
 *    its first located entity and nowhere else.
 * 3. **Geometry has no server-side type.** Tracks, polygons and camera paths
 *    are JSON in metadata, not PostGIS — nothing on the server can query them
 *    spatially.
 * 4. **Memory-sourced entities are not re-written by default** (`media:
 *    'authored'`). They already exist as the user's own memories; copying them
 *    under `sourceSystem: 'companion-atlas'` would double every pin on the next
 *    import. The consequence is that the exported event set is *not*
 *    self-contained: re-importing it into a **different** archive restores the
 *    story document but not the borrowed memories. Pass `media: 'all'` when
 *    that self-containment is what you want.
 * 5. **Place rows are the server's, not ours.** By default Atlas does not
 *    create Places; the roster travels as metadata and is restored by the
 *    importer, but a place Atlas invented never becomes a first-class
 *    CI-Server Place that other Companion apps can see.
 */
import {
  createEventInputFromStory,
  PLACE_EVENT,
  plainText,
  pointAt,
  readGeoJsonPoint,
  resolveInstant,
  storyEntities,
  TooLargeForMemory,
  type CreateEventInput,
  type Item,
  type MediaItem,
  type Place,
  type Story,
} from '@companion-atlas/story';
import { isUniqueId } from '../authoring/store.js';
import type { FileNames } from '../interop/fileNames.js';
import { safeIdPrefix } from '../interop/importFile.js';
import { content } from '../interop/ownIds.js';
import { CORRECTED_METRES, haversineMetres, type LatLon } from '../location/logic.js';
import { fingerprint } from '../story/resume.js';
import { isSchemaGap, memoryGraphQL, writeEvent, type MemorySource } from './client.js';

// ---------------------------------------------------------------------------
// Public shapes
// ---------------------------------------------------------------------------

export interface MemoryExportOptions {
  /** Link to the story, stored on its event. */
  shareUrl?: string;
  /**
   * Which located entities get their own `atlas-media` event.
   * - `authored` (default) — only entities Atlas owns. Entities that came from
   *   Companion Memory in the first place are left alone; they are already
   *   there, and re-writing them doubles every pin on the next import.
   * - `all` — write everything, for a self-contained export into a *different*
   *   archive. Expect duplicates when importing back into the source archive.
   * - `none` — the story document only.
   */
  media?: 'authored' | 'all' | 'none';
  /** Carry a place roster in the story event's metadata (default true). */
  includePlaces?: boolean;
  /** The roster to carry — normally `importFromMemory().places`. When omitted,
   *  one is derived from the story's own `placeId`/`placeName` fields. */
  places?: Place[];
  /**
   * Also write real CI-Server Place rows (default **false**).
   *
   * `createPlace` is an *assumed* mutation: nothing in this repo has been
   * verified against a live CI-Server that exposes it, so it stays opt-in and
   * degrades to a warning rather than failing the export. Verify the mutation
   * name and input shape against a real server before turning it on.
   */
  createPlaces?: boolean;
  /** Cap on the events saved (default 500) — an export is somebody's whole archive
   *  if they ask for `media: 'all'`, and each event takes two requests in a row. */
  maxWrites?: number;
  signal?: AbortSignal;
  onProgress?: (p: MemoryExportProgress) => void;
}

export interface MemoryExportProgress {
  phase: 'places' | 'media' | 'story';
  written: number;
  total: number;
  done: boolean;
}

export interface MemoryExportResult {
  /** True only when the story event itself was written. Media/place failures
   *  are degradations (see `failed`), because the story document already holds
   *  everything needed to reconstruct them. */
  ok: boolean;
  storyEventId?: string;
  mediaEventIds: string[];
  placeIds: string[];
  /** Entities the mapping deliberately did not write, with the reason. */
  skipped: { id: string; reason: string }[];
  /** Entities the server refused. Reasons are scrubbed of credentials. */
  failed: { id: string; reason: string }[];
  /** Machine-readable list of what this particular export could not carry —
   *  render it next to the success message rather than claiming a clean save. */
  lossy: string[];
  warnings: string[];
  error?: string;
}

/** The event inputs an export would send. Pure — no network, so the mapping is
 *  unit-testable on its own and a caller can preview a write. */
export interface MemoryExportPlan {
  story: CreateEventInput;
  media: CreateEventInput[];
  places: Place[];
  skipped: { id: string; reason: string }[];
  lossy: string[];
}

// ---------------------------------------------------------------------------
// Mapping (pure)
// ---------------------------------------------------------------------------

/** An entity `mediaToEntities` derived from a reconstruction (`<id>#derived`).
 *  Its source `MediaItem` is already written in full, so writing it again would
 *  place a second pin on the same spot for the same memory. */
const isDerived = (id: string) => id.endsWith('#derived');

/** Was this entity already in Companion Memory before Atlas touched it? A journey gives its photos ids of its own. */
function isFromMemory(item: Item, media?: MediaItem): boolean {
  return item.source?.kind === 'ci-memory' || !!item.source?.memoryId || !!media?.sourceMemoryId || item.id.startsWith('sb-media-mem:');
}

/** What tells its event from the others. A drawing has one, however many stories show it. */
export function sourceIdOf(item: Item, story: Story): string {
  if (item.source?.kind === 'manual' && isUniqueId(item.id)) return `drawing:${item.id}`;
  return item.source?.sourceId ?? `${story.id}:${item.id}`;
}

/** Where its event is. 181 degrees east in a file is 179 west in a Memory. A line or an area has none. */
export function positionOf(item: Item): { lat: number; lon: number } | undefined {
  // A track has no single position; anchor it at its first sample and let the
  // full path ride in metadata (lossy point 3).
  const at = 'position' in item ? item.position : item.type === 'track' ? item.path[0] : undefined;
  return at && pointAt(at.lat, at.lon);
}

function timeOf(item: Item): string | undefined {
  const t = item.time;
  if (typeof t === 'string') return t;
  if (t) return t.at ?? t.start;
  if (item.type === 'track') return item.path[0]?.time;
  return undefined;
}

/** A date as Memory has it: the instant that the map shows. Memory would read a day, or a time without an offset, as UTC. */
function momentOf(time: string | undefined, lon: number): string | undefined {
  const ms = resolveInstant(time, lon);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

const momentAt = (item: Item): string | undefined => momentOf(timeOf(item), positionOf(item)?.lon ?? 0);
const nameIn = (item: Item): string => wordsOf(item).title ?? item.placeName ?? '';

const isNear = (a: LatLon, b: LatLon): boolean => Math.abs(a.lat - b.lat) <= 1e-6 && Math.abs(a.lon - b.lon) <= 1e-6;
function sameSpot(a: Item, b: Item): boolean {
  const [here, there] = [positionOf(a), positionOf(b)];
  return !!here && !!there && isNear(here, there);
}

/** What an event looks like, as Memory gives it back. */
function lookOf(item: Item): string {
  const { lat, lon } = positionOf(item)!;
  return JSON.stringify([nameIn(item), lat.toFixed(6), lon.toFixed(6)]);
}

const pictureIn = (item: Item): string | undefined => ('media' in item ? item.media.url : undefined);

const textIn = (item: Item): string | undefined => wordsOf(item).description?.trim() || undefined;
/** Whether the event has the text of the place. Version 0.3.4 and earlier sent it with the marks of its formatting. */
function hasText(event: Item, item: Item): boolean {
  const [then = '', now = ''] = [textIn(event), textIn(item)];
  return then === now || plainText(then, true).trim() === now;
}

/** What else there is to it. Memory gives an event back without its picture or its recording: only "Import from Memory" brings those. */
const detailsOf = (item: Item): string =>
  content([textIn(item), pictureIn(item), item.type === 'track' && [item.path.length, item.path.at(-1)]]);

/**
 * Whether version 0.3.4 or earlier sent `time` for a place, and Memory made `event` of it. It sent the text as it
 * was, which Memory reads as UTC: a time without a zone is off by that of the place. For a place without a date it
 * sent the day on which the map began.
 */
function sentEarlier(time: string | undefined, event: string | undefined): boolean {
  const sent = Date.parse(time ?? '');
  return !Number.isFinite(sent) || Math.abs(sent - Date.parse(event ?? '')) <= 14 * 3_600_000;
}

/**
 * What Atlas saved as `item`, with the title, text, date and place that somebody has given its event in their Memory
 * since. A place without a date stays without one: Memory has the day on which it was saved.
 */
export function asCorrected(
  item: Item, event: { title?: string | null; description?: string | null; startTime?: string | null; endTime?: string | null; locationCoordinates?: unknown },
): Item {
  const sent = wordsOf(item);
  const [title, text] = [event.title?.trim() || sent.title?.trim(), event.description?.trim() || sent.description?.trim()];
  const changed = { ...item };
  if (title !== sent.title?.trim() || text !== sent.description?.trim()) {
    // The first line of a note is its title, unless it has another one.
    Object.assign(changed, item.type === 'note'
      ? { title: text && title !== firstLine(text) ? title : undefined, text: text ?? title } : { title, description: text });
  }
  // The path of a recording has its places and dates.
  if (!('position' in changed) || !changed.position) return changed;

  const [spot, time] = [readGeoJsonPoint(event.locationCoordinates), timeOf(item)];
  const moment = momentAt(item);
  if (spot && !isNear(spot, positionOf(item)!)) changed.position = spot;
  // Up to version 0.3.4, a time without a zone went there as it was.
  const isExact = /(?:Z|[+-]\d\d:?\d\d)$/i.test(time ?? '');
  if (moment && event.startTime && Date.parse(event.startTime) !== Date.parse(moment) && (isExact || !sentEarlier(time, event.startTime))) {
    const end = typeof item.time === 'object' && (item.time.end ?? item.time.stop) && event.endTime;
    changed.time = end ? { start: event.startTime, end } : { at: event.startTime };
  }
  return changed;
}

/** At most one change apart: the same thing in another version of its story, and not one that has the same id in another story. */
function isVersion(a: Item, b: Item): boolean {
  const moment = momentAt(a);
  const same = [nameIn(a) === nameIn(b), sameSpot(a, b), moment === momentAt(b)].filter(Boolean).length;
  // Without a date there is less to tell them apart by, and many places have a hotel.
  return same > 1 && (moment !== undefined || nameIn(a) !== '' && haversineMetres(positionOf(a)!, positionOf(b)!) <= CORRECTED_METRES);
}

/** What something from a story goes by there, from the id of its event. */
const inStoryOf = (sourceId: string): string => /^place:[^/]+\/(.+)$/s.exec(sourceId)?.[1] ?? '';

/**
 * A Memory and what opened files brought, for one map. The Memory comes back without the events that Atlas made of
 * these things before. They look the same: an event that somebody moved or gave another date stays, beside its thing.
 *
 * Each thing comes back with the id of its event in the Memory, so that saving it again changes that one. The place
 * of a map file goes by what it is, and by the name of the file. Its id here changes with every change of the file,
 * and its number there can mean the place beside it by then. Another file can have the same place with another text,
 * picture or recording, or with none. That one gets an event of its own, and never changes what is there.
 *
 * Something from a story goes by what it is, too, and by its name there. Two stories can have the same ids, and the
 * map has only the newest events of a Memory: with the name alone, one would replace the other unseen.
 *
 * `events` has the ids of the things by those of the events that are left out for them.
 */
export function overMemory(
  memory: Story, opened: readonly Item[], names: FileNames,
): { memory: Story; things: readonly Item[]; events: ReadonlyMap<string, string> } {
  // What is the same in two files is one thing.
  const things = [...new Map(opened.map((item) => [item.id, item])).values()];
  const events = new Map<string, string>();
  // Another story has no events.
  if (memory.id !== 'companion-memory' || !things.length) return { memory, things, events };
  /**
   * `name` is what something goes by in its story. Until version 0.3.4, `before` was its id. That of a place in a map
   * file began with `numbered`.
   */
  const idsOf = (item: Item, look: string, moment?: string): { now: string; name?: string; before?: string; numbered?: string } => {
    const { loose, inStory, file = '' } = names.of.get(item.id) ?? {};
    if (isUniqueId(item.id)) return { now: sourceIdOf(item, memory) };
    // A recording can begin at a place with the same name.
    const place = `place:${fingerprint(content([look, moment, pictureIn(item), item.type === 'track']))}`;
    if (loose && inStory !== undefined) return { now: `${place}/${loose}`, name: loose, before: `${memory.id}:${inStory}` };
    return { now: `${place}.${fingerprint(file)}`, numbered: `${memory.id}:${safeIdPrefix(file)}_` };
  };
  const placed = things.flatMap((item) => {
    if (!positionOf(item)) return [];
    const [look, moment] = [lookOf(item), momentAt(item)];
    return { item, look, moment, details: detailsOf(item), ...idsOf(item, look, moment) };
  });
  type Thing = typeof placed[number];
  // "Import from Memory" brings things as they were sent, and not as events.
  const sent = (memory.items ?? []).filter((event) => positionOf(event) && (event.source?.kind !== 'ci-memory' || event.source.sourceId));

  const details = new Map(sent.map((event) => [event, detailsOf(event)]));

  const byId = new Map(placed.flatMap((thing) =>
    [thing.now, thing.before, thing.name].flatMap((id) => id === undefined ? [] : [[id, thing] as const])).reverse());
  const byLook = new Map<string, Thing[]>();
  for (const thing of placed) {
    const alike = byLook.get(thing.look);
    if (alike) alike.push(thing);
    else byLook.set(thing.look, [thing]);
  }

  /** The ids of their events. */
  const saved = new Map<Thing, string>();
  const isIn = (event: Item, thing?: Thing): boolean => {
    if (!thing) return false;
    events.set(event.id, thing.item.id);
    if (!saved.has(thing)) saved.set(thing, sourceIdOf(event, memory));
    return true;
  };
  const isEarly = (id: string): boolean => id.startsWith(`${memory.id}:`);
  /** Whether version 0.3.4 and earlier gave this id to the event of what an opened file brought. */
  const wasOf = (id: string, item: Item): boolean => names.then.get(id.slice(memory.id.length + 1)) === item.id;
  const isAlike = (event: Item, thing: Thing): boolean => thing.details === details.get(event);
  /** Its own event, with its text. Without its picture, that of a photo looks like the pin beside it. */
  const isOwn = (event: Item, { item, now }: Thing): boolean => {
    const id = sourceIdOf(event, memory);
    return (id === now || (wasOf(id, item) && nameIn(event) === nameIn(item))) && textIn(event) === textIn(item);
  };
  /** Made of a thing in the same file, or in another version of it. */
  const isFrom = (event: Item, { item, now, name, before, numbered }: Thing): boolean => {
    const id = sourceIdOf(event, memory);
    if (id === now || id === before || (name ? inStoryOf(id) === name : id.replace(/-\d+$/, '') === now)) return true;
    return !!numbered && isEarly(id) && (id.startsWith(numbered) || wasOf(id, item));
  };
  const ids = new Set(sent.map((event) => sourceIdOf(event, memory)));
  /** What the event can be of, going by its name, spot and date. */
  const sameAs = (event: Item): Thing[] => {
    const id = sourceIdOf(event, memory);
    const named = byId.get(id) ?? byId.get(inStoryOf(id));
    // Its own event can be somewhere else by now. This one is of another story.
    const isIt = !!named && (named.now === id || !ids.has(named.now)) && sameSpot(named.item, event);
    const moment = momentAt(event);
    return [...byLook.get(lookOf(event)) ?? [], ...(isIt ? [named] : [])]
      .filter((thing) => thing.moment === moment);
  };
  const notOwn = sent.filter((event) => !isIn(event, sameAs(event).find((thing) => !saved.has(thing) && isOwn(event, thing))));
  // Then what is the same in every way: of two places with one name at one spot, each has its own text.
  const rest = notOwn.filter((event) => {
    const same = sameAs(event).filter((thing) => isAlike(event, thing));
    return !isIn(event, same.find((thing) => !saved.has(thing)) ?? same.find((thing) => thing.look === lookOf(event)));
  });
  const others = rest.filter((event) => !isIn(event, sameAs(event).find((thing) => !saved.has(thing) && isFrom(event, thing))));
  const changed = new Map<string, Item>();
  for (const event of others) {
    const id = sourceIdOf(event, memory);
    // It sent a note without its words.
    const bare = byId.get(id);
    // Memory names a place without a name after its surroundings. With other words it is another place, also one with
    // a name: version 0.3.4 sent that of a waypoint for both.
    const unnamed = event.title !== event.placeName ? undefined : byLook.get(lookOf({ ...event, title: undefined, placeName: undefined }))
      ?.filter(({ item }) => wasOf(id, item) && hasText(event, item));
    const alike = !nameIn(event) && bare && sameSpot(bare.item, event) ? [bare] : byLook.get(lookOf(event)) ?? unnamed ?? [];
    const left = isEarly(id) ? alike.filter((thing) => {
      const time = timeOf(thing.item);
      return !saved.has(thing) && sentEarlier(time, timeOf(event)) && (isFrom(event, thing) || !!time && isAlike(event, thing));
    }) : [];
    // More than one can be it, also by the text: then it stays.
    const [one] = [left, left.filter((thing) => isAlike(event, thing))].find((some) => some.length === 1) ?? [];
    if (!isIn(event, one)) changed.set(id, event);
  }

  const used = new Set(saved.values());
  const inStories = new Map<string, string[]>();
  for (const id of changed.keys()) {
    const name = inStoryOf(id);
    if (name) inStories.set(name, [...inStories.get(name) ?? [], id]);
  }
  const idFor = ({ item, now, name, before }: Thing): string => {
    const isLeft = (id: string) => changed.has(id) && !used.has(id);
    // Nothing else has this id. Every other one can be of another story.
    if (name && !isLeft(now)) {
      const isIt = (id: string) => isLeft(id) && isVersion(changed.get(id)!, item);
      const version = [...inStories.get(name) ?? [], before!].find(isIt);
      if (version) return version;
    }
    let id = now;
    for (let n = 2; used.has(id); n++) id = name ? now.replace('/', `-${n}/`) : `${now}-${n}`;
    return id;
  };
  const sourceIds = new Map(placed.map((thing) => {
    const id = saved.get(thing) ?? idFor(thing);
    used.add(id);
    return [thing.item, id];
  }));
  return {
    memory: events.size ? { ...memory, items: memory.items!.filter(({ id }) => !events.has(id)) } : memory,
    things: things.map((item) => (sourceIds.has(item) ? { ...item, source: { ...item.source, sourceId: sourceIds.get(item) } } : item)),
    events,
  };
}

/** A picture that is stored in the story itself, as a journey has them from opened files. */
const isStored = (media?: MediaItem): boolean => !!media?.uri.startsWith('data:');

/** `saved` has the id of the event in Memory that each place got, which has the picture. */
export function withoutStoredPictures(story: Story, saved: ReadonlyMap<string, string> = new Map()): Story {
  const stored = new Set(story.media?.filter(isStored).map((media) => media.id));
  let bare = 0;
  const items = story.items?.map((item): Item => {
    if ((item.type !== 'photo' && item.type !== 'video') || !item.media.url.startsWith('data:')) return item;
    bare++;
    const { id, title, description, time, position, placeId, placeName, source } = item;
    const memoryId = saved.get(id);
    return { id, title, description, time, position, placeId, placeName, type: 'marker', source: memoryId ? { kind: 'ci-memory', memoryId } : source };
  });
  if (!stored.size && !bare) return story;
  return {
    ...story,
    items,
    media: story.media?.filter((media) => !stored.has(media.id)),
    scenes: story.scenes.map((scene) => ({ ...scene, mediaIds: scene.mediaIds?.filter((id) => !stored.has(id)) })),
  };
}

/** When something without a date of its own was drawn, if that is known. */
function drawnAt(item: Item): string | undefined {
  const at = item.source?.drawnAt;
  return typeof at === 'string' && Number.isFinite(Date.parse(at)) ? at : undefined;
}

/** The first line of a note, short enough to be its title. */
function firstLine(text: string): string {
  const line = [...text.split(/\r?\n/, 1)[0]!];
  return line.length > 80 ? `${line.slice(0, 79).join('').trimEnd()}…` : line.join('');
}

/** The words an entity goes by in Companion Memory. A note has them in `text`, and seldom has a title. */
function wordsOf(item: Item, source?: MediaItem): Pick<CreateEventInput, 'title' | 'description'> {
  const title = item.title ?? source?.caption;
  const description = item.description ?? source?.description;
  if (item.type !== 'note') return { title, description };

  const text = item.text.trim();
  const name = title || firstLine(text);
  return { title: name || undefined, description: text && text !== name ? text : description };
}

/**
 * Build every `createEvent` input an export would send, without sending any.
 *
 * Anything skipped is reported rather than dropped: silently losing an entity is
 * how an export comes back missing three pins that nobody can account for.
 */
export function planExport(story: Story, opts: MemoryExportOptions = {}): MemoryExportPlan {
  const mode = opts.media ?? 'authored';
  const now = new Date().toISOString();
  const mediaById = new Map((story.media ?? []).map((m) => [m.id, m]));
  const places = opts.includePlaces === false ? [] : (opts.places ?? placesFromStory(story));

  const skipped: { id: string; reason: string }[] = [];
  const events: CreateEventInput[] = [];

  if (mode !== 'none') {
    for (const item of storyEntities(story)) {
      if (isDerived(item.id)) { skipped.push({ id: item.id, reason: 'derived from a media item already written' }); continue; }
      const source = mediaById.get(item.id);
      if (mode === 'authored' && isFromMemory(item, source)) {
        skipped.push({ id: item.id, reason: 'already a Companion Memory row (pass media:"all" to copy it)' });
        continue;
      }
      const position = positionOf(item);
      if (!position) { skipped.push({ id: item.id, reason: 'it has no place on the map' }); continue; }
      const time = momentOf(timeOf(item), position.lon);

      events.push({
        ...wordsOf(item, source),
        eventType: time ? 'atlas-media' : PLACE_EVENT,
        startTime: time ?? drawnAt(item) ?? now,
        endTime: typeof item.time === 'object' ? momentOf(item.time?.end ?? item.time?.stop, position.lon) : undefined,
        locationName: item.placeName ?? source?.locationName ?? undefined,
        locationCoordinates: { type: 'Point', coordinates: [position.lon, position.lat] },
        sourceType: 'media',
        sourceSystem: 'companion-atlas',
        sourceId: sourceIdOf(item, story),
        metadata: {
          atlas: 'media',
          storyId: story.id,
          storyTitle: story.title,
          // The canonical entity, whole. CI-Server has no media columns on
          // `createEvent`, so this is the only thing that makes an exported
          // photo come back as a photo rather than an anonymous pin.
          item,
          // `item` has the picture. A second copy would soon make the event too large.
          mediaItem: isStored(source) ? { ...source, uri: undefined, thumbnailUri: undefined } : source,
          placeId: item.placeId,
          placeName: item.placeName,
          people: source?.people?.length ? source.people : undefined,
          exif: source?.exif,
        },
        sharingLevel: 'private',
      });
    }
  }

  const storyEvent = createEventInputFromStory(story, { shareUrl: opts.shareUrl });
  storyEvent.metadata = {
    ...storyEvent.metadata,
    atlas: 'story',
    // The roster travels with the story so a re-import restores named places
    // even against a server whose `places()` doesn't know them (lossy point 5).
    places: places.length ? places : undefined,
    mediaEventCount: events.length,
  };

  const lossy = [
    'Photos and videos are saved as links to where they are now, not copied, except pictures stored inside a story file. A link to a picture in a Companion Memory opens only in Atlas, while it is connected to that Memory.',
    'Companion Memory shows the story at one place. The whole trip comes back when you open it in Atlas.',
    'Routes and camera moves are kept for Atlas. Other apps will not show them.',
  ];
  if (events.some((event) => !['marker', 'note'].includes((event.metadata!.item as Item).type))) {
    lossy.push('When you open Atlas again, photos and recordings are pins on the map. “Import from Memory” brings them back as they were.');
  }
  if (events.some((event) => event.eventType === PLACE_EVENT)) {
    lossy.push('Companion Memory needs a date for everything. Notes and places without one are listed there on the day you drew or saved them.');
  }
  if (mode === 'authored' && skipped.some((s) => s.reason.startsWith('already a Companion Memory'))) {
    lossy.push('Memories that came from Companion Memory were not saved again, so this copy is not complete on its own.');
  }
  if (opts.createPlaces !== true && places.length) {
    lossy.push('Places are kept inside the story. None were added to the places in Companion Memory.');
  }

  return { story: storyEvent, media: events, places, skipped, lossy };
}

/**
 * The places a story knows about, from the `placeId`/`placeName` its entities
 * carry. The fallback when the caller has no live roster to pass — a story
 * loaded from a file has never seen `places()`, and exporting it should still
 * carry the names it does know rather than nothing.
 *
 * Coordinates are the mean of the entities at that place: unlike the import
 * side (where inventing a coordinate for a server row would overwrite the
 * server's own considered decision to have none), here there is no server row
 * to contradict — the alternative is a named place with no location at all.
 */
export function placesFromStory(story: Story): Place[] {
  const acc = new Map<string, { name?: string; lat: number; lon: number; n: number; visits: number }>();
  for (const item of storyEntities(story)) {
    const id = item.placeId ?? (item.placeName ? `name:${item.placeName}` : undefined);
    if (!id) continue;
    const cur = acc.get(id) ?? { lat: 0, lon: 0, n: 0, visits: 0 };
    cur.name ??= item.placeName;
    cur.visits += 1;
    const p = positionOf(item);
    // On the side of the date line where the others are.
    if (p) { cur.lat += p.lat; cur.lon += p.lon + 360 * Math.round((cur.lon / (cur.n || 1) - p.lon) / 360); cur.n += 1; }
    acc.set(id, cur);
  }
  return [...acc.entries()].map(([id, v]) => ({
    id,
    name: v.name,
    latitude: v.n ? v.lat / v.n : undefined,
    longitude: v.n ? v.lon / v.n - 360 * Math.round(v.lon / v.n / 360) : undefined,
    visitStats: { visitCount: v.visits },
  }));
}

// ---------------------------------------------------------------------------
// The write
// ---------------------------------------------------------------------------

/**
 * ASSUMED, opt-in (see `MemoryExportOptions.createPlaces`). Not verified
 * against a live CI-Server: both the mutation name and the input fields are a
 * guess modelled on `PlaceType`. It fails soft — a schema gap turns into one
 * warning and the export continues — but do not build on it until someone has
 * run it against a real server.
 */
const CREATE_PLACE_MUTATION = /* GraphQL */ `
  mutation AtlasCreatePlace($input: CreatePlaceInput!) {
    createPlace(input: $input) { id name }
  }
`;

function scrub(e: unknown, src: MemorySource): string {
  const msg = e instanceof Error ? e.message : String(e);
  return src.token ? msg.split(src.token).join('<token>') : msg;
}

/** What this page has saved to each Memory by now. There is not room for everything in one save, and the next one goes on with the rest. */
const sentTo = new Map<string, Set<string>>();

/** Why an export stopped, after what it had saved by then. */
function unfinished(why: string, saved: number): string {
  if (!saved) return why;
  return `Only ${saved} ${saved === 1 ? 'item was' : 'items were'} saved, not the story. ${why}`;
}

/**
 * Export a story into Companion Memory.
 *
 * Resolves — never rejects — so a save button can't take React down with it.
 * `ok` reflects the story event only; check `failed`/`warnings`/`lossy` to tell
 * the user what actually landed.
 *
 * ```ts
 * const r = await exportStoryToMemory(memory, story, {
 *   shareUrl: location.href,
 *   places,                       // from importFromMemory()
 *   onProgress: (p) => setSaving(`${p.phase} ${p.written}/${p.total}`),
 * });
 * if (!r.ok) toast(r.error!);
 * ```
 */
export async function exportStoryToMemory(
  src: MemorySource,
  story: Story,
  opts: MemoryExportOptions = {},
): Promise<MemoryExportResult> {
  const plan = planExport(story, opts);
  const maxWrites = Math.max(1, opts.maxWrites ?? 500);
  // `plan.lossy` is what the mapping knows before it talks to a server; what
  // the server then refuses (Place rows it can't create, rows it rejects) is
  // equally lossy and gets appended as it happens.
  const lossy = [...plan.lossy];
  const warnings: string[] = [];
  const failed: { id: string; reason: string }[] = [];
  const mediaEventIds: string[] = [];
  const saved = new Map<string, string>();
  const placeIds: string[] = [];
  const report = (phase: MemoryExportProgress['phase'], written: number, total: number, done: boolean) => {
    try { opts.onProgress?.({ phase, written, total, done }); } catch { /* the caller's problem */ }
  };

  // --- Places (opt-in, unverified mutation) --------------------------------
  if (opts.createPlaces === true && plan.places.length) {
    report('places', 0, plan.places.length, false);
    for (const [i, place] of plan.places.entries()) {
      if (opts.signal?.aborted) break;
      try {
        const data = await memoryGraphQL<{ createPlace?: { id?: string } }>(
          src,
          CREATE_PLACE_MUTATION,
          {
            input: {
              name: place.name ?? place.id,
              placeKind: place.placeKind,
              latitude: place.latitude,
              longitude: place.longitude,
            },
          },
          { signal: opts.signal },
        );
        if (data?.createPlace?.id) placeIds.push(data.createPlace.id);
      } catch (e) {
        if (isSchemaGap(e)) {
          // The server has no such mutation. One warning, then stop trying —
          // 200 identical failures is not more informative than one.
          warnings.push('This Companion Memory has no `createPlace` mutation; places travel as story metadata only.');
          lossy.push('Places are kept inside the story, because this Companion Memory cannot add them.');
          break;
        }
        failed.push({ id: place.id, reason: scrub(e, src) });
      }
      report('places', i + 1, plan.places.length, false);
    }
    report('places', placeIds.length, plan.places.length, true);
  }

  // --- Authored media ------------------------------------------------------
  const room = Math.max(0, maxWrites - 1); // -1: the story event
  const before = sentTo.get(src.url) ?? new Set<string>();
  sentTo.set(src.url, before);
  const told = (event: CreateEventInput) => `${event.sourceId} ${fingerprint(content(event.metadata))}`;
  // Only if there is not room for everything. It has to go through every picture for this.
  const first = new Set(plan.media.length > room ? plan.media.filter((event) => !before.has(told(event))) : []);
  const mediaToWrite = [...first, ...plan.media.filter((event) => !first.has(event))].slice(0, room);
  const left = first.size - room;
  if (left > 0) {
    warnings.push(`Atlas saves ${room.toLocaleString()} items at a time. Export again for the other ${left.toLocaleString()}.`);
  }
  if (mediaToWrite.length) {
    report('media', 0, mediaToWrite.length, false);
    for (const [i, input] of mediaToWrite.entries()) {
      if (opts.signal?.aborted) break;
      try {
        const { id } = await writeEvent(src, input, { signal: opts.signal });
        mediaEventIds.push(id);
        before.add(told(input));
        saved.set((input.metadata!.item as Item).id, id);
      } catch (e) {
        if (opts.signal?.aborted) break;
        // One bad row must not lose the story. The whole document goes out with
        // the story event below regardless, so this is a degradation, not a
        // failure — but it IS reported, because a half-written export that
        // claims success is how a person loses a photo without being told.
        failed.push({ id: String(input.sourceId), reason: scrub(e, src) });
      }
      report('media', i + 1, mediaToWrite.length, false);
    }
    report('media', mediaEventIds.length, mediaToWrite.length, true);
  }

  // --- The story itself, last ---------------------------------------------
  // Deliberately after its media: it should not appear before the pins it
  // refers to exist.
  if (opts.signal?.aborted) {
    return {
      ok: false, mediaEventIds, placeIds, skipped: plan.skipped, failed, lossy, warnings,
      error: unfinished('Export canceled.', mediaEventIds.length),
    };
  }
  report('story', 0, 1, false);
  try {
    const write = (event: CreateEventInput) => writeEvent(src, event, { signal: opts.signal });
    const { id, withoutPhotos } = await write(plan.story).catch(async (e: unknown) => {
      const lighter = withoutStoredPictures(story, saved);
      if (!(e instanceof TooLargeForMemory) || lighter === story) throw e;
      return { ...await write(planExport(lighter, opts).story), withoutPhotos: true };
    });
    if (withoutPhotos) lossy.unshift('The photos inside this story are too large to send with it, so it was saved without them.');
    report('story', 1, 1, true);
    return { ok: true, storyEventId: id, mediaEventIds, placeIds, skipped: plan.skipped, failed, lossy, warnings };
  } catch (e) {
    report('story', 0, 1, true);
    return {
      ok: false,
      mediaEventIds,
      placeIds,
      skipped: plan.skipped,
      failed,
      lossy,
      warnings,
      error: unfinished(scrub(e, src), mediaEventIds.length),
    };
  }
}
