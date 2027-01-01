/**
 * Companion Memory (CI-Server) ⇄ canonical Story/MediaItem.
 *
 * Verified against CI-Server `origin/main` (NestJS code-first GraphQL at
 * `/graphql`, MapView's own query). Corrects the earlier CI-Earth-2 PR #8
 * assumptions:
 *   - `includeTypes` is the lowercase slug **`"event"`**, not `"EventType"`
 *     (the capitalized value silently matches zero rows).
 *   - `previewUrl`/`mediaUrl` come back as **relative** presigned paths
 *     (`/companion/…?X-Amz-Signature=…`, good for five minutes). The CI-Server
 *     origin serves them under `/static`; see `gatewayMediaPath`. An old one can
 *     be signed again with `REFRESH_MEDIA_QUERY`.
 *   - Local endpoint is `http://localhost:3030/graphql` (or, via the proxy,
 *     `https://ci-server.localhost/api/graphql`); the `:8000` port was stale.
 *
 * Kept free of `fetch` so every mapping is unit-tested; the server connector
 * (`server/src/connectors.ts`) does the transport with a Portal OIDC bearer.
 */
import { STORY_SCHEMA_ID, type GeoPoint, type Item, type MediaItem, type Story } from './schema.js';
import { pointAt } from './mapFile.js';
import { instantMs, loadStory, storyEntities, timelineBounds, withPictures } from './normalize.js';

/**
 * The kinds of event a Google Timeline import writes: a stay at a place, the way between two and a
 * whole trip. There can be thousands of them, so the globe loads memories without them
 * (`excludeEventTypes`) and shows the visits only as a layer of their own.
 */
export const TIMELINE_EVENT_TYPES: readonly string[] = ['visit', 'travel', 'journey'];

/** Located media memories, paginated newest-first for CI-Server's stable
 *  keyset cursor. `$query` searches for words, and without them the server
 *  takes its "timed" path;
 *  `includeTypes:["event"]` + `hasLocation:true` restricts to located events
 *  (the MapView surface). Full-story callers reverse the collected pages after
 *  paging so the canonical Story remains chronological. */
export const LOCATED_MEDIA_QUERY = /* GraphQL */ `
  query AtlasLocatedMedia($query: String = "", $first: Int = 100, $after: String, $startTime: String, $endTime: String, $bbox: [Float!], $eventTypes: [String!]) {
    search(
      input: {
        query: $query
        includeTypes: ["event"]
        # Left unfiltered by default (null == no filter, confirmed against a
        # live server). This used to hardcode
        # ["capture.photo","capture.video","photo","video"], which is an exact
        # IN match and therefore matched zero rows on a real import — that data
        # types its located events as "event"/"trip"/"order"/"transaction", so
        # Atlas connected successfully and then rendered an empty globe. The
        # capture.* list had already been widened once for the same reason; the
        # taxonomy is open-ended, so enumerating it is the wrong shape. Any
        # located event is a memory worth placing. Callers that genuinely want
        # only photos/videos can pass $eventTypes.
        eventTypes: $eventTypes
        hasLocation: true
        startTime: $startTime
        endTime: $endTime
        bbox: $bbox
        sortBy: "time"
        # CI-Server's timed cursor is stable in its native newest-first order;
        # ascending requests can report hasNextPage=false before the full
        # total. Consumers that need chronology reverse after collecting pages.
        sortOrder: "desc"
        first: $first
        after: $after
      }
    ) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges {
        cursor
        node {
          __typename
          ... on EventType {
            id
            eventType
            title
            description
            startTime
            endTime
            locationName
            locationCoordinates
            participantEntityIds
            mediaContentType
            previewUrl
            mediaUrl
            mediaWidth
            mediaHeight
            category
            durationMinutes
            sourceSystem
            sourceId
            # 'ingest' means the source gave no date and startTime is only the
            # import wall clock — such rows must not be placed on a timeline.
            timeSource
            location { id name placeKind }
          }
        }
      }
    }
  }
`;

/**
 * The same located-event journey for an appliance-addressed Portal `history`
 * token. CI-Memory's historyScope guard rejects free-text `SearchInput.query`,
 * EventType.description and participantEntityIds, even when the query asks only
 * for located events. Keep this selection within its documented read surface;
 * never relax the Memory server guard to make an Atlas query pass.
 */
export const LOCATED_HISTORY_QUERY = /* GraphQL */ `
  query AtlasLocatedHistory($first: Int = 100, $after: String, $startTime: String, $endTime: String, $bbox: [Float!], $eventTypes: [String!]) {
    search(input: {
      includeTypes: ["event"]
      eventTypes: $eventTypes
      hasLocation: true
      startTime: $startTime
      endTime: $endTime
      bbox: $bbox
      sortBy: "time"
      sortOrder: "desc"
      first: $first
      after: $after
    }) {
      totalCount
      pageInfo { hasNextPage endCursor }
      edges {
        cursor
        node {
          __typename
          ... on EventType {
            id
            eventType
            title
            startTime
            endTime
            locationName
            locationCoordinates
            mediaContentType
            previewUrl
            mediaUrl
            mediaWidth
            mediaHeight
            category
            durationMinutes
            sourceSystem
            timeSource
            location { id name placeKind }
          }
        }
      }
    }
  }
`;

/**
 * Legs of a journey asked for in one request. Memory refuses a query that counts more than 150 (one
 * for each field it selects, so 8 for each leg below) or has more than 200 aliases.
 */
export const POSITION_TRACK_BATCH = 10;

/**
 * Memory's location history (`ci.position`) between the stops of one to `POSITION_TRACK_BATCH` legs:
 * `POSITION_TRACK_QUERIES[n - 1]` asks for `n`, under the aliases `leg0` to `leg<n-1>`, each with its
 * own `PositionTrackInput`. Every field and input here is one that a Portal `history` token may use
 * (CI-Memory `historyScope.ts`). Each point's `activityType` is what the source recorded: Google
 * Timeline's upper snake case (`IN_TRAIN`), its iPhone spelling (`in passenger vehicle`), or a GPX
 * track's type. A point stands for a time bucket when Memory thins the read out. Its place is then
 * the bucket's first fix.
 */
export const POSITION_TRACK_QUERIES: readonly string[] = Array.from({ length: POSITION_TRACK_BATCH }, (_, size) => {
  const legs = Array.from({ length: size + 1 }, (__, i) => `leg${i}`);
  return /* GraphQL */ `
  query AtlasRecordedLegs(${legs.map((leg) => `$${leg}: PositionTrackInput`).join(', ')}) {
${legs.map((leg) => `    ${leg}: positionTrack(input: $${leg}) { points { startTime endTime latitude longitude activityType } hasNextPage }`).join('\n')}
  }
`;
});

/** One point of Memory's location history. */
export interface RecordedPoint {
  /** When it was there: the first fix of its bucket. */
  ms: number;
  lat: number;
  lon: number;
  /** As its source recorded it, when it did. */
  activityType?: string;
}

/**
 * The points that `POSITION_TRACK_QUERIES` answered under one alias, in the order of their times.
 * Null for an answer of another shape or one with more points than fit on a page: a part of the
 * way is not drawn as the way. Points without a usable time or place are left out.
 */
export function recordedPointsFromMemory(answer: unknown, alias: string): RecordedPoint[] | null {
  const track = (answer as Record<string, { points?: unknown; hasNextPage?: unknown } | null | undefined> | null)?.[alias];
  if (!track || !Array.isArray(track.points) || track.hasNextPage === true) return null;
  const points: RecordedPoint[] = [];
  for (const raw of track.points as { startTime?: unknown; latitude?: unknown; longitude?: unknown; activityType?: unknown }[]) {
    const ms = typeof raw?.startTime === 'string' ? Date.parse(raw.startTime) : NaN;
    const at = typeof raw?.latitude === 'number' && typeof raw.longitude === 'number'
      && !(raw.latitude === 0 && raw.longitude === 0) ? pointAt(raw.latitude, raw.longitude) : undefined;
    if (!Number.isFinite(ms) || !at) continue;
    const activityType = typeof raw.activityType === 'string' && raw.activityType.trim() ? raw.activityType : undefined;
    points.push({ ms, lat: at.lat, lon: at.lon, ...(activityType ? { activityType } : {}) });
  }
  return points.sort((a, b) => a.ms - b.ms);
}

/**
 * A located query that may leave kinds of event out as well (`$excludeEventTypes`, for
 * `TIMELINE_EVENT_TYPES`). A Memory from before `SearchInput.excludeEventTypes` refuses the whole
 * query, so only a caller that then sends the plain query uses one (see `lacksExcludeEventTypes`).
 * The plain queries stay as they were: everything else sends them to any Memory.
 */
function withExclusion(query: string): string {
  const out = query
    .replace('$eventTypes: [String!])', '$eventTypes: [String!], $excludeEventTypes: [String!])')
    .replace(/\n([ \t]*)eventTypes: \$eventTypes\n/, '\n$1eventTypes: $eventTypes\n$1excludeEventTypes: $excludeEventTypes\n');
  if (!out.includes(', $excludeEventTypes: [String!])') || !/\n[ \t]*excludeEventTypes: \$excludeEventTypes\n/.test(out)) {
    throw new Error('This located query has no eventTypes to put an exclusion beside.');
  }
  return out;
}

/** `LOCATED_MEDIA_QUERY` with `$excludeEventTypes`. For the globe's own load and the API server's
 *  connector, which send `LOCATED_MEDIA_QUERY` to a Memory that refuses this one. */
export const LOCATED_MEDIA_QUERY_EXCLUDING = withExclusion(LOCATED_MEDIA_QUERY);
/** `LOCATED_HISTORY_QUERY` with `$excludeEventTypes`, for a `history` token. The same fallback. */
export const LOCATED_HISTORY_QUERY_EXCLUDING = withExclusion(LOCATED_HISTORY_QUERY);

/**
 * Whether Memory refused a query because it has no `SearchInput.excludeEventTypes`. It then says
 * `Field "excludeEventTypes" is not defined by type "SearchInput"`. That query is worth sending again
 * without it. Any other is not.
 */
export function lacksExcludeEventTypes(error: unknown): boolean {
  return /\bexcludeEventTypes\b/.test(error instanceof Error ? error.message : String(error));
}

/** Sign media links again, at most 100 at a time, in the same order. Null for one that is not the
 *  caller's file. A `history` token may ask too. */
export const REFRESH_MEDIA_QUERY = /* GraphQL */ `
  query AtlasRefreshMedia($urls: [String!]!) {
    refreshMediaUrls(urls: $urls)
  }
`;

/** Memory has one event for each (sourceSystem, sourceId). Sent again, this brings its title, time and
 *  place up to date and leaves the rest of it as it was: see `writeMemoryEvent`. */
const CREATE_EVENT_MUTATION = /* GraphQL */ `
  mutation AtlasCreateEvent($input: CreateEventInput!) {
    createEvent(input: $input) { id title description eventType metadata }
  }
`;

/** Null when the event is deleted. */
const UPDATE_EVENT_MUTATION = /* GraphQL */ `
  mutation AtlasUpdateEvent($input: UpdateEventInput!) {
    updateEvent(input: $input) { id }
  }
`;

const RESTORE_EVENT_MUTATION = /* GraphQL */ `
  mutation AtlasRestoreEvent($input: RestoreByIdInput!) {
    restoreEvent(input: $input) { id }
  }
`;

/**
 * Read a PostGIS / GeoJSON Point `{ type:'Point', coordinates:[lng, lat] }`.
 * Note the [lng, lat] axis order. Rejects non-numbers, NaN, and the (0,0)
 * null-island sentinel so missing coordinates never render at the Gulf of Guinea.
 */
export function readGeoJsonPoint(value: unknown): GeoPoint | null {
  if (value == null || typeof value !== 'object') return null;
  const coords = (value as { coordinates?: unknown }).coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const [lng, lat] = coords as unknown[];
  if (typeof lat !== 'number' || typeof lng !== 'number' || (lat === 0 && lng === 0)) return null;
  return pointAt(lat, lng) ?? null;
}

interface MemoryPlaceRef {
  id?: string;
  name?: string;
  placeKind?: string;
}

interface MemoryEventNode {
  __typename?: string;
  id?: string;
  eventType?: string | null;
  title?: string;
  description?: string;
  startTime?: string;
  endTime?: string;
  locationName?: string;
  locationCoordinates?: unknown;
  participantEntityIds?: string[] | null;
  mediaContentType?: string | null;
  previewUrl?: string | null;
  mediaUrl?: string | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  category?: string | null;
  durationMinutes?: number | null;
  sourceSystem?: string | null;
  sourceId?: string | null;
  timeSource?: string | null;
  location?: MemoryPlaceRef | null;
}

const STORY_EVENT = 'atlas-story';
/** Something saved from Atlas that has a place and no date, such as a note. Memory wants a date for
 *  each event, so this one's only says when it was made. */
export const PLACE_EVENT = 'atlas-place';

/** A journey saved from Atlas is a story to open. As a memory it would be a pin that says nothing. */
function isMemory(node: MemoryEventNode | undefined): node is MemoryEventNode & { id: string } {
  return node?.__typename === 'EventType' && !!node.id && node.eventType !== STORY_EVENT;
}

/**
 * CI-Server documents `timeSource: 'ingest'` as "this is not a real date" — the
 * source carried no time and `startTime` holds the import wall clock only
 * because the column is NOT NULL. Keep existing photo pins in their original
 * positions, but flag their clocks so they cannot establish travel speeds.
 */
function hasRealTime(node: MemoryEventNode): boolean {
  return node.timeSource !== 'ingest';
}

/** Memory supplies start/end dates even when it has no duration in minutes.
 * Keep an explicit zero. A missing end or an import time cannot establish dwell. */
function eventDurationMinutes(node: MemoryEventNode): number | undefined {
  const minutes = node.durationMinutes;
  if (minutes != null) return Number.isFinite(minutes) && minutes >= 0 ? minutes : undefined;
  if (!hasRealTime(node) || !node.startTime || !node.endTime) return;
  // The year 1 or 9999 stands for an end that nobody knows.
  const elapsed = instantMs(node.endTime) - instantMs(node.startTime);
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed / 60_000 : undefined;
}

/** What Google Timeline calls a visit or a trip that it gave no name of its own. Its place says more. */
const UNNAMED: Readonly<Record<string, string>> = { visit: 'visit', journey: 'trip' };

/**
 * The title of a located event. A visit titled `Visit` or a trip titled `Trip`, as the Google Timeline import
 * titles those it has no name for, is called after its place instead, when it has one.
 */
export function memoryTitle(node: {
  eventType?: string | null; title?: string | null; locationName?: string | null; location?: { name?: string | null } | null;
}): string | undefined {
  const generic = node.eventType ? UNNAMED[node.eventType] : undefined;
  const place = node.location?.name ?? node.locationName ?? undefined;
  if (generic && place && (!node.title?.trim() || node.title.trim().toLowerCase() === generic)) return place;
  return node.title ?? node.locationName ?? undefined;
}

/** Shared place/category fields both projections attach to their item. */
function placeFields(node: MemoryEventNode) {
  return {
    placeId: node.location?.id ?? undefined,
    // Prefer the resolved Place's name over the raw event locationName, which
    // is often the event's own title repeated back ("SUNSESHLA - October 9nd").
    placeName: node.location?.name ?? node.locationName ?? undefined,
    category: node.category ?? undefined,
    durationMinutes: eventDurationMinutes(node),
  };
}

function mediaKind(node: MemoryEventNode): MediaItem['kind'] | null {
  const ct = node.mediaContentType;
  if (typeof ct === 'string' && ct.length > 0) {
    if (ct.startsWith('image/')) return 'image';
    if (ct.startsWith('video/')) return 'video';
    return null; // audio/other memory rows are not placed as located media here
  }
  return node.previewUrl ? 'image' : null;
}

const SIGNED_OBJECT = /^\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\/[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\?([^#]*)/;

/**
 * Where the gateway serves a signed object: `/static/<bucket>/<uuid>`. Any other path stays as it
 * is. Only the prefix changes, because encoding the query again can break the signature.
 */
export function gatewayMediaPath(path: string): string {
  const query = SIGNED_OBJECT.exec(path)?.[1];
  return query && /(?:^|&)X-Amz-Signature=[^&\s]+(?:&|$)/.test(query) ? '/static' + path : path;
}

/** Resolve a CI-Server relative presigned path against the server origin. */
function resolveUrl(url: string | null | undefined, origin?: string): string | undefined {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  const path = gatewayMediaPath(url);
  if (!origin) return path; // caller didn't provide an origin — leave relative
  return `${origin.replace(/\/$/, '')}${path.startsWith('/') ? '' : '/'}${path}`;
}

export interface MemoryMapOptions {
  /** CI-Server origin used to absolutize relative presigned media URLs. */
  origin?: string;
}

/**
 * Map a raw CI-Server GraphQL `search` result to canonical `MediaItem[]`. Only
 * located media events with a displayable thumbnail survive; each carries
 * provenance (`sourceMemoryId`) for `atlas_query_memory` and time/size metadata.
 */
export function mediaItemsFromMemory(result: unknown, opts: MemoryMapOptions = {}): MediaItem[] {
  const edges = (result as { search?: { edges?: unknown } })?.search?.edges;
  if (!Array.isArray(edges)) return [];

  const items: MediaItem[] = [];
  for (const edge of edges) {
    const node = (edge as { node?: MemoryEventNode })?.node;
    if (!isMemory(node)) continue;

    const kind = mediaKind(node);
    if (!kind) continue;

    const location = readGeoJsonPoint(node.locationCoordinates);
    if (!location) continue;

    const media = resolveUrl(node.mediaUrl, opts.origin);
    const thumb = resolveUrl(node.previewUrl, opts.origin);

    items.push({
      id: `mem:${node.id}`,
      kind,
      uri: media ?? thumb ?? '',
      thumbnailUri: thumb,
      caption: node.title ?? node.locationName ?? undefined,
      description: node.description ?? undefined,
      locationName: node.locationName ?? undefined,
      people: node.participantEntityIds?.length ? node.participantEntityIds : undefined,
      capturedAt: node.startTime ?? undefined,
      ...(!hasRealTime(node) ? { timeEstimated: true } : {}),
      durationMinutes: eventDurationMinutes(node),
      location,
      sourceMemoryId: node.id,
      exif:
        node.mediaWidth || node.mediaHeight
          ? { width: node.mediaWidth ?? undefined, height: node.mediaHeight ?? undefined }
          : undefined,
    });
  }
  return items;
}

/**
 * Build a canonical `Story` from a raw CI-Server `search()` result — the read
 * path that lets the globe render **live Companion Memory**. Each located media
 * event becomes a `MediaItem` (which `deriveModel` projects into a memory pin +
 * inspector card); the clock window is derived from their capture times. Pass
 * `opts.origin` so relative presigned media URLs resolve against the server.
 */
export function memoryToStory(
  result: unknown,
  opts: MemoryMapOptions & { id?: string; title?: string } = {},
): Story {
  const media = mediaItemsFromMemory(result, opts);
  const markers = locatedMarkersFromMemory(result);
  const times = [
    ...media.map((m) => m.capturedAt),
    // TimeSpec is `string | { at?, start? }`, so narrow before reading `at`
    // (on the string branch `.at` is String.prototype.at, not a timestamp).
    ...markers.map((k) => (typeof k.time === 'object' && k.time ? k.time.at ?? k.time.start : k.time)),
  ]
    .map((t) => (t ? instantMs(t) : NaN))
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);
  const timeline = times.length
    ? { start: new Date(times[0]!).toISOString(), stop: new Date(times[times.length - 1]!).toISOString() }
    : undefined;
  return loadStory({
    schema: STORY_SCHEMA_ID,
    id: opts.id ?? 'companion-memory',
    title: opts.title ?? 'Companion Memory',
    // Without any date, the clock would stand at the start of 1970.
    ...(timeline ? { timeline } : { createdAt: new Date().toISOString() }),
    media,
    items: markers,
    scenes: [],
  });
}

/**
 * Located events that carry no media, projected as `marker` items.
 *
 * `mediaItemsFromMemory` drops any event `mediaKind` can't classify, which is
 * correct for building *media* — but it meant a real Companion Memory rendered
 * an empty globe. A personal import's located events are overwhelmingly
 * calendar entries, trips and orders with a place and a time but no photo
 * (`mediaContentType`, `previewUrl` and `mediaUrl` all null); every one of them
 * was silently discarded, so the viewer connected, reported success, and showed
 * nothing. A memory with a location and a time is worth a pin whether or not a
 * picture is attached, so those become markers here. Anything media-bearing is
 * left to `mediaItemsFromMemory` so it is not placed twice.
 */
export function locatedMarkersFromMemory(result: unknown): Extract<Item, { type: 'marker' }>[] {
  const edges = (result as { search?: { edges?: unknown } })?.search?.edges;
  if (!Array.isArray(edges)) return [];

  const out: Extract<Item, { type: 'marker' }>[] = [];
  for (const edge of edges) {
    const node = (edge as { node?: MemoryEventNode })?.node;
    if (!isMemory(node)) continue;
    if (mediaKind(node)) continue; // media-bearing rows belong to mediaItemsFromMemory
    if (!hasRealTime(node)) continue;

    const position = readGeoJsonPoint(node.locationCoordinates);
    if (!position) continue;

    out.push({
      id: `mem:${node.id}`,
      type: 'marker',
      position,
      ...(node.startTime && node.eventType !== PLACE_EVENT ? { time: { at: node.startTime } } : {}),
      // With the id that it has on the device it was saved from, which may still show it.
      source: { kind: 'ci-memory', memoryId: node.id, ...(node.sourceSystem === 'companion-atlas' && node.sourceId ? { sourceId: node.sourceId } : {}) },
      title: memoryTitle(node),
      description: node.description ?? undefined,
      ...placeFields(node),
    });
  }
  return out;
}

/** The `$input` for the `createEvent` write-back mutation, built from a story. */
export interface CreateEventInput {
  title?: string;
  description?: string;
  eventType: string;
  startTime: string;
  endTime?: string;
  locationName?: string;
  locationCoordinates?: { type: 'Point'; coordinates: [number, number] };
  sourceType: string;
  sourceSystem: string;
  sourceId: string;
  /** Name a key that has no value now, as `undefined`: what is not named keeps the value Memory has. */
  metadata?: Record<string, unknown>;
  /** Always this one: Memory shows an event only to its owner. */
  sharingLevel: 'private';
}

/** Build the idempotent `createEvent` input that saves a story as a memory. */
export function createEventInputFromStory(story: Story, opts: { shareUrl?: string } = {}): CreateEventInput {
  const bounds = timelineBounds(story);
  // Where it begins, and not at a picture that one of its scenes shows.
  let anchor: GeoPoint | undefined = story.scenes.find((scene) => scene.camera?.location)?.camera?.location;
  for (const e of anchor ? [] : storyEntities(story)) {
    if ('position' in e && e.position) {
      anchor = e.position;
      break;
    }
    if (e.type === 'track' && e.path[0]) {
      anchor = { lat: e.path[0].lat, lon: e.path[0].lon, height: e.path[0].height };
      break;
    }
  }

  return {
    title: story.title,
    description: story.description,
    eventType: STORY_EVENT,
    startTime: bounds.start,
    endTime: bounds.stop !== bounds.start ? bounds.stop : undefined,
    locationName: undefined,
    locationCoordinates: anchor ? { type: 'Point', coordinates: [anchor.lon, anchor.lat] } : undefined,
    sourceType: 'story',
    sourceSystem: 'companion-atlas',
    sourceId: story.id,
    metadata: {
      schema: story.schema,
      sceneCount: story.scenes.length,
      mediaCount: (story.media?.length ?? 0) + (story.items?.length ?? 0),
      // Persist the journey itself. Without the document the saved event is just
      // a title and a dot: it can't be re-opened or replayed, and a curator's
      // narratives + agent provenance are lost the moment it's saved.
      story,
      // Hoisted for indexing/queries — who (or what) assembled this journey.
      provenance: story.provenance,
      shareUrl: opts.shareUrl,
    },
    sharingLevel: 'private',
  };
}

const NOT_CONFIRMED = 'Companion Memory did not confirm the save.';

/** Companion Memory did not take a request because of its size. */
export class TooLargeForMemory extends Error {}

/**
 * What Memory has of this and Atlas does not have at hand: the pictures that the scenes of a story show, while the
 * file with them is not open, and the photo or the recording at a place that another file has as a plain pin.
 */
function onlyThere(noted: Record<string, unknown>, metadata: Record<string, unknown>): Record<string, unknown> | undefined {
  const [was, is] = [noted.item, metadata.item] as ({ type?: string } | null | undefined)[];
  if (is?.type === 'marker' && was?.type && was.type !== 'marker') return { item: was, mediaItem: noted.mediaItem };
  if (!noted.story || !metadata.story) return undefined;
  const story = metadata.story as Story;
  try {
    const whole = withPictures(story, loadStory(noted.story));
    return whole === story ? undefined : { story: whole };
  } catch {
    // Something else has changed what is there, and nothing of it can be read.
    return undefined;
  }
}

/** The description that Atlas gave the event the last time. Up to 0.3.4 it did not note it. */
function lastWords(noted: Record<string, unknown>): string {
  const { words, story, item, mediaItem } = noted as Record<string, { description?: string } | undefined> & { words?: string };
  return words ?? (story ?? item)?.description ?? mediaItem?.description ?? '';
}

/**
 * Save an event as it is now, whether Memory has none yet, an earlier version of it, or one that the
 * person deleted there: saving it again asks for it back. Rejects unless Memory confirmed all of it,
 * because an earlier version that stayed in place looks just like a save.
 *
 * A description that is no longer the one Atlas wrote is the person's own. It stays, as Memory itself
 * keeps a title, time and place that they corrected. So do pictures that only Memory has, unless they
 * make a story too large: then the answer says that it was saved `withoutPhotos`.
 *
 * @param send Sends one GraphQL operation and resolves with its `data`. Rejects with `TooLargeForMemory`
 *   when Memory does not take that much at once.
 */
export async function writeMemoryEvent(
  send: (query: string, variables: Record<string, unknown>) => Promise<unknown>,
  input: CreateEventInput,
): Promise<{ id: string; title?: string; withoutPhotos?: boolean }> {
  const words = input.description ?? '';
  const metadata = { ...input.metadata, words };
  const answer = await send(CREATE_EVENT_MUTATION, { input: { ...input, metadata } }) as {
    createEvent?: {
      id?: string; title?: string; description?: string | null; eventType?: string | null;
      metadata?: Record<string, unknown> | null;
    };
  } | null;
  const { id, title, description, eventType, metadata: noted } = answer?.createEvent ?? {};
  if (!id) throw new Error(NOT_CONFIRMED);

  // Only what `createEvent` left as it was. Memory takes a title, time or place in an update for the
  // person's own correction, and would keep it when Atlas saves the next one.
  // An update replaces all of the metadata, and Memory notes there which place it found by itself.
  // Without that note it takes the place for the person's own, and a pin moved in Atlas stays put.
  const there = description ?? '';
  const event = {
    id,
    ...(there !== words && there === lastWords(noted ?? {}) ? { description: words } : {}),
    ...(eventType && eventType !== input.eventType ? { eventType: input.eventType } : {}),
    metadata: { ...noted, ...metadata },
  };
  const kept = onlyThere(noted ?? {}, metadata);
  let withoutPhotos = false;
  const update = async (): Promise<boolean> => {
    const whole = kept && !withoutPhotos ? { ...event, metadata: { ...event.metadata, ...kept } } : event;
    const written = await send(UPDATE_EVENT_MUTATION, { input: whole }).catch((error: unknown) => {
      if (whole === event || !(error instanceof TooLargeForMemory)) throw error;
      withoutPhotos = true;
      return send(UPDATE_EVENT_MUTATION, { input: event });
    }) as { updateEvent?: { id?: string } | null } | null;
    return !!written?.updateEvent?.id;
  };
  if (!await update()) {
    await send(RESTORE_EVENT_MUTATION, { input: { id } });
    if (!await update()) throw new Error(NOT_CONFIRMED);
  }
  return withoutPhotos ? { id, title, withoutPhotos } : { id, title };
}
