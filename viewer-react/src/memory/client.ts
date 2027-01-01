import {
  LOCATED_MEDIA_QUERY, LOCATED_HISTORY_QUERY, LOCATED_MEDIA_QUERY_EXCLUDING, LOCATED_HISTORY_QUERY_EXCLUDING, REFRESH_MEDIA_QUERY,
  TIMELINE_EVENT_TYPES, TooLargeForMemory, createEventInputFromStory, lacksExcludeEventTypes, writeMemoryEvent,
  memoryToStory, type CreateEventInput, type Story, PLACES_QUERY, placesFromResponse, type Place,
  KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY,
  journeyStops, spanSearchVariables, tripPlaceSearchVariables, tripSearchVariables, tripsFromMemory, withTripPlace, withoutMovement,
  type JourneyStop, type MemorySpan, type MemoryTrip,
  POSITION_TRACK_QUERIES, readRecordedLegs, type LegWindow,
} from '@companion-atlas/story';
import type { MemoryScope } from './scope.js';
import { deviceToken } from '../auth/deviceKey.js';

function endpointOf(url: string): { endpoint: string; origin: string } {
  const trimmed = url.replace(/\/+$/, '');
  const endpoint = /\/graphql$/.test(trimmed) ? trimmed : `${trimmed}/graphql`;
  // Hosted CI-Memory exposes GraphQL under /api/graphql, but its signed media
  // gateway lives at the site root (/static/...). A direct API server uses
  // /graphql and also keeps media at its root. The dev /memory proxy is left
  // intact because it forwards both GraphQL and media to the API server.
  return { endpoint, origin: endpoint.replace(/\/(?:api\/)?graphql$/, '') };
}

/**
 * The CI-Server origin a `MemorySource` points at, without `/graphql` — what
 * relative presigned media paths (`/companion/…?X-Amz-Signature=…`) resolve
 * against. Exported so the import/export modules don't each re-derive it.
 */
export function memoryOrigin(src: MemorySource): string {
  return endpointOf(src.url).origin;
}

/**
 * Strip any query string / fragment before an endpoint goes into an error
 * message. Operators do paste `…/graphql?token=<jwt>` into `?memory=`, and an
 * error string ends up in the DOM, in a screenshot, and in whatever log the
 * host collects. A token must never travel with a diagnostic.
 */
function redact(endpoint: string): string {
  return endpoint.replace(/[?#].*$/, '');
}

interface Answer<T> {
  res: Response;
  text: string;
  json?: { data?: T; errors?: { message?: string; extensions?: { code?: string } }[] };
}

/** Memory refuses a sign-in with a 401, or with this GraphQL error on a 200. */
const refused = ({ res, json }: Answer<unknown>): boolean =>
  res.status === 401 || !!json?.errors?.some((error) => error.extensions?.code === 'UNAUTHENTICATED');

/** A GraphQL *validation* failure — the server does not have that field/arg —
 *  as opposed to a runtime error, which retrying with fewer fields won't fix. */
const UNKNOWN_FIELD = /cannot query field|unknown field|unknown type|unknown argument|has no field|is not defined by type|did you mean/i;

/**
 * True when an error says "this server's schema doesn't have that" — the one
 * class of failure worth answering by asking for less.
 */
export function isSchemaGap(e: unknown): boolean {
  return UNKNOWN_FIELD.test(e instanceof Error ? e.message : String(e));
}

const TOO_LARGE = 'This is more than Companion Memory takes at once. Download it as a file instead.';
const MAX_BODY_BYTES = 10 * 1024 * 1024;

/** What an addressed history grant may ask: located events, signed media links, routes and private-place checks. */
const HISTORY_QUERIES: ReadonlySet<string> = new Set([
  LOCATED_HISTORY_QUERY, LOCATED_HISTORY_QUERY_EXCLUDING, REFRESH_MEDIA_QUERY, ...POSITION_TRACK_QUERIES,
  KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY,
]);

/**
 * POST one GraphQL operation to Companion Memory. The single transport for
 * every memory call in the viewer — import, export, places — so the auth,
 * CORS and GraphQL-error conventions below exist in exactly one place.
 */
export async function memoryGraphQL<T>(
  src: MemorySource,
  query: string,
  variables: Record<string, unknown>,
  opts: { signal?: AbortSignal } = {},
): Promise<T> {
  // An addressed history grant is deliberately narrower than the ordinary
  // Memory connection. Keep every other query/mutation off this bearer even
  // when a future UI accidentally calls the generic transport with it. Home and
  // work are in it too: without them, nothing from that history may leave.
  if (src.historyScope && !HISTORY_QUERIES.has(query)) {
    throw new Error('This Companion approval permits located history only.');
  }
  const { endpoint } = endpointOf(src.url);
  const body = JSON.stringify({ query, variables });
  // The gateway in front of a Memory refuses more, and a page may not read that answer.
  if (new Blob([body]).size > MAX_BODY_BYTES) throw new TooLargeForMemory(TOO_LARGE);

  const post = async (own: string | null): Promise<Answer<T>> => {
    const apiKey = src.apiKey ?? own;
    let res: Response;
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(apiKey ? { 'x-api-key': apiKey } : {}),
          ...(src.token && !own ? { authorization: `Bearer ${src.token}` } : {}),
        },
        // Keep cookies available for deployments that accept them. CI-Server's
        // guarded GraphQL path still needs the bearer/API key the viewer supplies.
        credentials: src.historyScope || own ? 'omit' : 'include',
        body,
        signal: opts.signal,
      });
    } catch (e) {
      // A caller that walked away (unmounted component, superseded import) is not
      // a connectivity problem — reporting it as one would send someone chasing a
      // server config over their own navigation.
      if ((e as { name?: string } | null)?.name === 'AbortError') throw e;
      // fetch only rejects on network/CORS failures, and cannot say which. A server
      // whose CORS allowlist lacks this origin looks the same as one that is down.
      throw new Error(
        `Couldn't reach Companion Memory at ${redact(endpoint)}. Check your connection and that the server is running. ` +
        'If it is, its owner may need to let Atlas connect.',
      );
    }

    // GraphQL errors ride on a NON-2xx response too — Apollo/Nest return 400 with a
    // perfectly good { errors: [...] } body for validation failures. Reading the
    // status first threw away the one message that says what's actually wrong.
    const text = await res.text();
    try { return { res, text, json: JSON.parse(text) as Answer<T>['json'] }; }
    catch { return { res, text }; /* not JSON (proxy/HTML error page) */ }
  };

  // A phone app signs in with tokens of its own that run out in minutes (auth/deviceKey.ts), so a
  // refused one is replaced and the request sent once more.
  let own = src.historyScope || src.apiKey ? null : await deviceToken(src.url);
  let answer = await post(own);
  if (own && refused(answer)) {
    own = await deviceToken(src.url, own);
    answer = await post(own);
  }
  const { res, text, json } = answer;

  // An error page can repeat the request that caused it.
  const clean = (message: string) => [src.token, src.apiKey, own]
    .reduce((kept: string, sent) => (sent ? kept.split(sent).join('<token>') : kept), message);

  // A proxy in front of it may take less.
  if (res.status === 413) throw new TooLargeForMemory(TOO_LARGE);
  if (json?.errors?.length) throw new Error(clean(json.errors[0]?.message ?? 'Companion Memory GraphQL error'));
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? 'Sign in to Companion Memory and reconnect Atlas.'
      : text ? clean(text).slice(0, 160) : 'Check the server address.';
    throw new Error(`Companion Memory returned HTTP ${res.status}. ${hint}`);
  }
  if (!json) throw new Error(`The server at ${redact(endpoint)} did not answer like a Companion Memory. Check the address.`);
  return json.data as T;
}

/**
 * Per endpoint: does this Memory take `SearchInput.excludeEventTypes`? Learnt from its first answer
 * and kept while the page is open, so an older Memory costs one refused request and no more.
 */
const timelineFilter = new Map<string, boolean>();

/** Test seam: forget which Memories can leave the Timeline out. */
export function forgetTimelineFilter(): void {
  timelineFilter.clear();
}

/** Whether this Memory can leave kinds of event out: undefined until Atlas has asked it, then true
 *  or false. */
export function leavesOutTimeline(src: MemorySource): boolean | undefined {
  return timelineFilter.get(endpointOf(src.url).endpoint);
}

/**
 * Run a located search that leaves the Timeline kinds out (`run(true)`). A Memory from before
 * `excludeEventTypes` refuses it. Then it runs once more as before (`run(false)`). That Memory gets
 * the older query from then on. Any other error is thrown as it is.
 */
export async function withoutTimeline<T>(src: MemorySource, run: (exclude: boolean) => Promise<T>): Promise<T> {
  const key = endpointOf(src.url).endpoint;
  if (timelineFilter.get(key) !== false) {
    try {
      const out = await run(true);
      timelineFilter.set(key, true);
      return out;
    } catch (e) {
      if (!lacksExcludeEventTypes(e)) throw e;
      timelineFilter.set(key, false);
    }
  }
  return run(false);
}

/** The located query for this source with the variable that leaves the Timeline out of it. */
function locatedQuery(src: MemorySource, exclude: boolean): { query: string; leaveOut: Record<string, unknown> } {
  if (!exclude) return { query: src.historyScope ? LOCATED_HISTORY_QUERY : LOCATED_MEDIA_QUERY, leaveOut: {} };
  return {
    query: src.historyScope ? LOCATED_HISTORY_QUERY_EXCLUDING : LOCATED_MEDIA_QUERY_EXCLUDING,
    leaveOut: { excludeEventTypes: [...TIMELINE_EVENT_TYPES] },
  };
}

/** CI-Server clamps `first` to this; asking for more silently returns 100. */
export const MAX_PAGE_SIZE = 100;
/** Stop runaway paging on a very large memory. */
const HARD_CAP = 2000;

interface SearchEnvelope {
  search?: {
    totalCount?: number;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    edges?: unknown[];
  };
}

export interface MemorySource extends MemoryScope {
  /** CI-Server origin (`http://localhost:3030`) or full GraphQL endpoint. */
  url: string;
  /** Portal/CI-Server bearer token. CI-Server's guarded GraphQL path requires this or an API key. */
  token?: string;
  /** CI-Server API key. Sent through its dedicated x-api-key header. */
  apiKey?: string;
  /** Page size for the located-media query. */
  first?: number;
  /** Use the field-limited query for a person-approved, appliance-addressed history token. */
  historyScope?: boolean;
}

/** The newest memories are on the globe, and Memory has older ones that are not. */
export interface PartialMemory {
  shown: number;
  /** All that have a place, within the dates and the area that were asked for. */
  total: number;
}

/** What a located search found over all its pages, the newest first. */
interface LocatedPages {
  edges: unknown[];
  totalCount: number;
  /** Memory has more than Atlas read. */
  partial: boolean;
}

/**
 * Every page of a located search, the newest first, up to `maxItems` events. `variables` filter it; the
 * question is the field-limited one for a `history` sign-in.
 */
async function locatedPages(
  src: MemorySource, variables: Record<string, unknown>, maxItems: number, signal?: AbortSignal, excludeTimeline = false,
): Promise<LocatedPages> {
  const { query, leaveOut } = locatedQuery(src, excludeTimeline);
  // Page through the whole located set. `first: 200` was silently clamped to 100
  // server-side and never paged, so anyone with more than 100 located memories
  // just never saw the rest — with CI-Server's timed cursor, the native
  // newest-first order is the reliable direction for collecting every page.
  const first = Math.max(1, Math.min(src.first ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE, maxItems));
  const edges: unknown[] = [];
  let after: string | undefined;
  let totalCount = 0;
  let pages = 0;

  do {
    const data = await memoryGraphQL<SearchEnvelope>(src, query, {
      first, after, ...variables, ...leaveOut,
    }, { signal });
    const search = data?.search;
    if (typeof search?.totalCount === 'number') totalCount = Math.max(totalCount, search.totalCount);
    const page = Array.isArray(search?.edges) ? search.edges : [];
    edges.push(...page.slice(0, maxItems - edges.length));
    const info = search?.pageInfo;
    after = info?.hasNextPage && info.endCursor ? info.endCursor : undefined;
    pages += 1;
    if (page.length === 0) break; // defensive: a server that lies about hasNextPage
  } while (after && edges.length < maxItems && pages < 50);

  // A total alone proves nothing: Atlas has to have stopped before the last page.
  return { edges, totalCount, partial: totalCount > edges.length && (!!after || edges.length === maxItems) };
}

/**
 * Fetch located Companion Memory from a CI-Server `search()` and return a
 * renderable `Story`. This is the app's connection to real memory — point the
 * viewer at a server with `?memory=<url>` (or `VITE_MEMORY_URL`) and the globe
 * renders your actual located events instead of the bundled sample.
 *
 * `onPartial` is called when there were more memories than Atlas loads at once.
 */
export async function fetchMemoryStory(
  src: MemorySource,
  opts: { onPartial?: (cut: PartialMemory) => void } = {},
): Promise<Story> {
  const { origin } = endpointOf(src.url);
  const maxItems = Math.max(1, Math.min(src.maxItems ?? HARD_CAP, HARD_CAP));
  // The globe reserves space for photos. Journey reads still include Timeline events.
  const { edges, totalCount, partial } = await withoutTimeline(src, exclude => locatedPages(src, {
    ...(src.startTime ? { startTime: src.startTime } : {}),
    ...(src.endTime ? { endTime: src.endTime } : {}),
    ...(src.bbox ? { bbox: src.bbox } : {}),
  }, maxItems, undefined, exclude));
  // Ask CI-Server for newest-first pages because that is the direction its
  // timed keyset cursor can page reliably. Restore chronological order before
  // handing the result to the canonical Story mapper and the time machine.
  edges.reverse();
  // `origin` (without /graphql) prefixes the relative presigned media URLs.
  const story = memoryToStory({ search: { totalCount, edges } }, { origin, title: 'Companion Memory' });
  if (partial) opts.onPartial?.({ shown: (story.media?.length ?? 0) + (story.items?.length ?? 0), total: totalCount });
  return story;
}

/** The most trips that Atlas lists. Google makes a few a year. */
const MOST_TRIPS = 500;
/** The most trips without a name that Atlas looks for the place of, the newest first. Older ones go by their days. */
const MOST_TRIP_PLACES = 100;
/** How many of those searches are out at once. */
const TRIP_PLACES_AT_ONCE = 4;

/** How a read for a journey is bounded: by the selection of a link, which it never goes past. Also in time. */
export interface JourneyRead {
  /** The dates, area and number of memories that the link opened Atlas with (`memoryScopeFromSearch`). */
  within?: MemoryScope;
  signal?: AbortSignal;
}

/** The area of a selection, for a search. */
const areaOf = (within?: MemoryScope) => (within?.bbox ? { bbox: within.bbox } : {});

/**
 * The trips that Google Timeline recognized, the newest first: Memory's `journey` events. None in a Memory without
 * them. Only those with a place, because a `history` sign-in may search for nothing else; Memory places a trip at
 * its first destination that a visit in the same export has. Within a selection, those that begin in it.
 */
export async function fetchTrips(src: MemorySource, { within, signal }: JourneyRead = {}): Promise<MemoryTrip[]> {
  const { edges } = await locatedPages(src, {
    ...tripSearchVariables(),
    ...(within?.startTime ? { startTime: within.startTime } : {}),
    ...(within?.endTime ? { endTime: within.endTime } : {}),
    ...areaOf(within),
  }, Math.min(MOST_TRIPS, within?.maxItems ?? MOST_TRIPS), signal);
  const trips = tripsFromMemory({ search: { edges } });
  // The import titles each trip `Trip`: the visit that placed it names it (`tripPlaceSearchVariables`).
  let next = 0;
  const named = async () => {
    while (next < Math.min(trips.length, MOST_TRIP_PLACES)) {
      const at = next++;
      const variables = tripPlaceSearchVariables(trips[at]!, within);
      if (!variables) continue;
      try {
        const found = await locatedPages(src, variables, 1, signal);
        trips[at] = withTripPlace(trips[at]!, { search: { edges: found.edges } });
      } catch (error) {
        // Without its place a trip still has its days.
        if ((error as { name?: string } | null)?.name === 'AbortError') throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: TRIP_PLACES_AT_ONCE }, named));
  return trips;
}

/** What Memory has in a span, to make a journey of. */
export interface MemorySpanRead {
  /** The search result in time order, with neither travel nor trips, for `journeyStops`. */
  result: { search: { totalCount: number; edges: unknown[] } };
  /** Its memories, projected as the globe projects them. */
  story: Story;
  /** Memory has more with a place in it than Atlas reads at once: then the earliest are missing. */
  partial?: PartialMemory;
}

/**
 * Everything with a place in a span, in the area and up to the number of memories of a selection. Rejects a span
 * that is none. The caller clips the span to the selection's dates (`spanWithin`).
 */
export async function fetchSpan(src: MemorySource, span: MemorySpan, { within, signal }: JourneyRead = {}): Promise<MemorySpanRead> {
  const { origin } = endpointOf(src.url);
  const most = Math.min(HARD_CAP, within?.maxItems ?? HARD_CAP);
  const { edges, totalCount, partial } = await locatedPages(src, { ...spanSearchVariables(span), ...areaOf(within) }, most, signal);
  edges.reverse();
  const result = withoutMovement({ search: { totalCount, edges } });
  const story = memoryToStory(result, { origin, title: 'Companion Memory' });
  return {
    result, story,
    ...(partial ? { partial: { shown: (story.media?.length ?? 0) + (story.items?.length ?? 0), total: totalCount } } : {}),
  };
}

/** The stops of a span that `fetchSpan` read, in time order (`journeyStops`). */
export interface MemorySpanStops extends MemorySpanRead {
  stops: JourneyStop[];
}

/** `fetchSpan` with the stops that its memories make. */
export async function fetchSpanStops(src: MemorySource, span: MemorySpan, read: JourneyRead = {}): Promise<MemorySpanStops> {
  const found = await fetchSpan(src, span, read);
  return { ...found, stops: journeyStops(found.result, found.story.media) };
}

interface PlacesQueryEnvelope {
  places?: {
    totalCount?: number;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    edges?: unknown[];
  };
}

/**
 * Fetch every named Place from Companion Memory — the room-to-planet
 * geographic entities memories happen *in*, distinct from the located
 * memories themselves (`fetchMemoryStory`). Same transport, same auth
 * (bearer/cookie via `memoryGraphQL()`); CI-Server's `places()` doesn't clamp
 * `first` server-side the way `search()` does, but page defensively anyway.
 */
export async function fetchPlaces(src: MemorySource): Promise<Place[]> {
  const first = Math.min(src.first ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE);
  const edges: unknown[] = [];
  let after: string | undefined;
  let pages = 0;

  do {
    const data = await memoryGraphQL<PlacesQueryEnvelope>(src, PLACES_QUERY, { first, after });
    const page = Array.isArray(data?.places?.edges) ? data.places!.edges! : [];
    edges.push(...page);
    const info = data?.places?.pageInfo;
    after = info?.hasNextPage && info.endCursor ? info.endCursor : undefined;
    pages += 1;
    if (page.length === 0) break; // defensive: a server that lies about hasNextPage
  } while (after && edges.length < HARD_CAP && pages < 50);

  return placesFromResponse({ places: { edges } });
}

/**
 * The recorded way and mode of each leg from Memory's location history, ten legs a request, one
 * request after another. See `readRecordedLegs`: a leg that was not asked, because a request before
 * it failed, is undefined. The error comes back with the rest.
 */
export function fetchRecordedLegs(
  src: MemorySource,
  legs: readonly LegWindow[],
  opts: { signal?: AbortSignal } = {},
): ReturnType<typeof readRecordedLegs> {
  return readRecordedLegs((query, variables) => memoryGraphQL(src, query, variables, opts), legs, src);
}

/** How long a save that gets no answer can hold up the next one. */
const SAVE_WAIT_MS = 60_000;

/** The last save that was asked for. A save takes several requests, so the next one waits for it:
 *  otherwise an older version that was slow could land on top of a newer one. */
let lastSave: Promise<unknown> = Promise.resolve();

/** Save one event, new or changed. Resolves once Memory has all of it. */
export function writeEvent(
  src: MemorySource,
  input: CreateEventInput,
  opts: { signal?: AbortSignal } = {},
): ReturnType<typeof writeMemoryEvent> {
  const save = lastSave.then(() =>
    writeMemoryEvent((query, variables) => memoryGraphQL(src, query, variables, opts), input));
  lastSave = lastSave.then(() => Promise.race([
    save.catch(() => undefined),
    new Promise((resolve) => { setTimeout(resolve, SAVE_WAIT_MS); }),
  ]));
  return save;
}

/**
 * Save a story into Companion Memory as a located `atlas-story` event. The same story again updates it.
 * `withoutPhotos` is the story without the photos stored inside it. It is saved when the whole one is too large.
 */
export async function saveStoryToMemory(
  src: MemorySource,
  story: Story,
  { shareUrl, withoutPhotos = story }: { shareUrl?: string; withoutPhotos?: Story } = {},
): ReturnType<typeof writeMemoryEvent> {
  const save = (s: Story) => writeEvent(src, createEventInputFromStory(s, { shareUrl }));
  try {
    return await save(story);
  } catch (error) {
    if (!(error instanceof TooLargeForMemory) || withoutPhotos === story) throw error;
    return { ...await save(withoutPhotos), withoutPhotos: true };
  }
}
