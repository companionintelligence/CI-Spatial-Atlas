/**
 * CI-Server Companion Memory GraphQL client.
 *
 * Verified against CI-Server `origin/main`: POST GraphQL to `/graphql`
 * (`http://localhost:3030/graphql` locally, or `https://ci-server.localhost/api/graphql`
 * through the proxy) with `Authorization: Bearer <PortalOIDCToken>` or
 * CI-Server's dedicated `x-api-key` header. The query,
 * mutation, node→MediaItem mapping, and story→createEvent input all live in the
 * shared `@companion-atlas/story` package (single source of truth); this module
 * is just the transport.
 */
import {
  LOCATED_MEDIA_QUERY,
  LOCATED_MEDIA_QUERY_EXCLUDING,
  TIMELINE_EVENT_TYPES,
  lacksExcludeEventTypes,
  mediaItemsFromMemory,
  createEventInputFromStory,
  readRecordedLegs,
  writeMemoryEvent,
  type LegWindow,
  type MediaItem,
  type RecordedLeg,
  type Story,
} from '@companion-atlas/story';

export interface CiMemoryClientConfig {
  /** GraphQL endpoint (e.g. `http://localhost:3030/graphql`). */
  endpoint: string;
  /** Origin used to absolutize CI-Server's relative presigned media URLs.
   *  Defaults to the endpoint's origin. */
  origin?: string;
  /** Portal OIDC bearer token or CI-Server JWT. */
  token?: string;
  /** CI-Server scoped API key, sent through its dedicated x-api-key header. */
  apiKey?: string;
  /** Ends a request that takes too long. */
  signal?: AbortSignal;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

export interface LocatedMediaParams {
  /** Words to search for. Without them it is everything, the newest first. */
  text?: string;
  /** How many photos and videos to answer with, over all pages. */
  limit?: number;
  /** How many events to read at a time. Memory gives 100 at most. */
  first?: number;
  after?: string;
  startTime?: string;
  endTime?: string;
  /** [minLon, minLat, maxLon, maxLat] (EPSG:4326). */
  bbox?: [number, number, number, number];
}

/** Events without a picture fill the pages too, so there may be many of them and nothing to show. The text of
 *  `atlas_query_memory` says how many events this makes. */
const MAX_PAGES = 20;

function originOf(endpoint: string): string | undefined {
  try {
    return new URL(endpoint).origin;
  } catch {
    return undefined;
  }
}

/** Unreachable, too slow, or something else lives at that address. */
function noAnswer(): never {
  throw new Error('Companion Memory did not answer.');
}

async function graphql<T>(cfg: CiMemoryClientConfig, query: string, variables: Record<string, unknown>): Promise<T> {
  const doFetch = cfg.fetchImpl ?? fetch;
  const res = await doFetch(cfg.endpoint, {
    method: 'POST',
    signal: cfg.signal,
    headers: {
      'content-type': 'application/json',
      ...(cfg.apiKey ? { 'x-api-key': cfg.apiKey } : {}),
      ...(cfg.token ? { authorization: `Bearer ${cfg.token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  }).catch(noAnswer);
  if (!res.ok) {
    // Memory answers a query it cannot read with a 400 that says why, as one from before
    // `excludeEventTypes` does. That reason is what `queryLocatedMedia` looks for.
    const refused = res.status === 400
      ? ((await res.json().catch(() => undefined)) as { errors?: Array<{ message: string }> } | undefined)
      : undefined;
    if (refused?.errors?.length) throw new Error(`Companion Memory: ${refused.errors.map((e) => e.message).join('; ')}`);
    throw new Error(`Companion Memory answered HTTP ${res.status}.`);
  }
  const json = (await res.json().catch(noAnswer)) as { data?: T; errors?: Array<{ message: string }> };
  if (json.errors?.length) throw new Error(`Companion Memory: ${json.errors.map((e) => e.message).join('; ')}`);
  if (!json.data) throw new Error('Companion Memory gave an empty answer.');
  return json.data;
}

interface SearchAnswer {
  search?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } };
}

/** When each Memory without `excludeEventTypes` said so, by endpoint. This server runs for weeks and a
 *  Memory can be updated meanwhile, so it is asked again after an hour. */
const withoutTimelineFilter = new Map<string, number>();
const ASK_AGAIN_MS = 60 * 60_000;

/** Test seam: forget which Memories cannot leave the Timeline out. */
export function forgetTimelineFilter(): void {
  withoutTimelineFilter.clear();
}

/**
 * Located photo and video memories as canonical `MediaItem[]`, the newest first.
 *
 * Google Timeline's visits, travel and journeys are left out. They have no picture. Thousands of
 * them would fill every page this reads before it came to a photo. A Memory from before
 * `excludeEventTypes` refuses that and is then asked as before.
 */
export async function queryLocatedMedia(cfg: CiMemoryClientConfig, params: LocatedMediaParams = {}): Promise<MediaItem[]> {
  const said = withoutTimelineFilter.get(cfg.endpoint);
  if (said === undefined || Date.now() - said >= ASK_AGAIN_MS) {
    try {
      const found = await locatedMedia(cfg, params, true);
      withoutTimelineFilter.delete(cfg.endpoint);
      return found;
    } catch (e) {
      if (!lacksExcludeEventTypes(e)) throw e;
      withoutTimelineFilter.set(cfg.endpoint, Date.now());
    }
  }
  return locatedMedia(cfg, params, false);
}

async function locatedMedia(cfg: CiMemoryClientConfig, params: LocatedMediaParams, exclude: boolean): Promise<MediaItem[]> {
  const { text, limit = 100, first = 100, startTime, endTime, bbox } = params;
  const query = exclude ? LOCATED_MEDIA_QUERY_EXCLUDING : LOCATED_MEDIA_QUERY;
  const leaveOut = exclude ? { excludeEventTypes: [...TIMELINE_EVENT_TYPES] } : {};
  const found: MediaItem[] = [];
  let after = params.after;
  for (let page = 0; page < MAX_PAGES && found.length < limit; page++) {
    const data = await graphql<SearchAnswer>(cfg, query, { query: text, first, after, startTime, endTime, bbox, ...leaveOut });
    found.push(...mediaItemsFromMemory(data, { origin: cfg.origin ?? originOf(cfg.endpoint) }));
    const { hasNextPage, endCursor } = data.search?.pageInfo ?? {};
    if (!hasNextPage || !endCursor) break;
    after = endCursor;
  }
  return found.slice(0, limit);
}

/**
 * The recorded way and mode of each leg from Memory's location history, ten legs a request. Null for
 * a leg that Memory has nothing usable for. Rejects when the first request fails. A leg stays
 * undefined when a later one does.
 */
export async function queryRecordedLegs(
  cfg: CiMemoryClientConfig,
  legs: readonly LegWindow[],
): Promise<(RecordedLeg | null | undefined)[]> {
  const read = await readRecordedLegs((query, variables) => graphql(cfg, query, variables), legs);
  if (read.error && !read.legs.some((leg) => leg !== undefined)) throw read.error;
  return read.legs;
}

/** Save a finished story back as a located memory. The same story again updates it. */
export async function saveStoryMemory(
  cfg: CiMemoryClientConfig,
  story: Story,
  shareUrl?: string,
): Promise<{ id: string }> {
  return writeMemoryEvent(
    (query, variables) => graphql(cfg, query, variables),
    createEventInputFromStory(story, { shareUrl }),
  );
}
