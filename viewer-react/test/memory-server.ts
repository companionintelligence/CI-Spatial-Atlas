/**
 * A fake CI-Server Companion Memory, shared by the import and round-trip
 * suites. Not a test file (no `.test.` in the name) so vitest doesn't collect
 * it.
 *
 * It is a *server*, not a stubbed `fetch`, for the same reason
 * `memory-client.test.ts` is: the transport under test does real things to a
 * real Response — reads the body before the status, parses non-JSON, follows
 * cursors — and a hand-rolled fetch stub tends to model the client's
 * assumptions back at it rather than the server's actual behaviour. Nothing
 * here reaches the network: it listens on 127.0.0.1 on an ephemeral port.
 *
 * It reproduces the CI-Server behaviours that have actually bitten this repo:
 *   - `search()` clamps `first` to 100 server-side, silently.
 *   - GraphQL validation failures come back as HTTP **400 with a valid
 *     `{errors:[…]}` body**.
 *   - `createEvent` has one row for each (sourceSystem, sourceId). Sent again, it answers with
 *     that row, and brings only its title, times and place up to date.
 *   - `updateEvent` takes an empty description for a wish to clear it, and a missing one for none.
 *   - Memory links an event to a place by itself, and notes that in the `metadata`. A link without
 *     the note is the person's own choice, so the place then stays as it is.
 *   - A deleted row stays, out of sight: `createEvent` still answers with it, `updateEvent`
 *     answers null, and `restoreEvent` brings it back.
 *   - An unknown field fails the *whole* query, which is what the import's
 *     `metadata` probe has to survive.
 *   - A Memory from before `excludeEventTypes` refuses any search that names it, in its own words.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeEvent {
  id: string;
  title?: string;
  description?: string;
  startTime?: string;
  endTime?: string;
  locationName?: string;
  locationCoordinates?: { type: 'Point'; coordinates: [number, number] } | null;
  participantEntityIds?: string[];
  mediaContentType?: string | null;
  previewUrl?: string | null;
  mediaUrl?: string | null;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  category?: string | null;
  durationMinutes?: number | null;
  sourceSystem?: string | null;
  timeSource?: string | null;
  location?: { id: string; name?: string; placeKind?: string } | null;
  metadata?: Record<string, unknown> | null;
  eventType?: string;
  /** With `sourceSystem`, the row that a repeated `createEvent` finds. */
  sourceId?: string;
  deleted?: boolean;
}

export interface FakePlace {
  id: string;
  name?: string;
  description?: string | null;
  placeKind?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  parentId?: string | null;
  visitStats?: { visitCount?: number; firstVisitAt?: string | null; lastVisitAt?: string | null };
}

/** A place that Memory knows the person by, such as their home. */
export interface FakeKnownPlace {
  id: string;
  kind: string;
  label?: string | null;
  coordinates: { lat: number; lng: number } | null;
}

export type FakeMode = 'ok' | 'empty' | 'malformed' | 'stuck' | 'unauth' | 'echoauth';

export interface FakeMemoryServer {
  url: string;
  events: FakeEvent[];
  places: FakePlace[];
  /** `knownPlaces`. Null is a server that does not have them. */
  knownPlaces: FakeKnownPlace[] | null;
  /** `knownPlaceCandidates`: the homes and workplaces Memory guessed. */
  knownPlaceCandidates: { kind: string; lat: number; lng: number }[];
  /** The variables of every search for Home and Work visits, which `searches` leaves out. */
  visitSearches: Record<string, unknown>[];
  /** What `createEvent` made a row from, in order — the export assertions read this. */
  created: { input: Record<string, unknown>; id: string }[];
  /** Every `search()` variables object the client sent, for filter assertions. */
  searches: Record<string, unknown>[];
  mode: FakeMode;
  /** When false, any query selecting `metadata` fails validation (older server). */
  supportsMetadata: boolean;
  /** When false, `places()` fails validation (a CI-Server predating Places). */
  supportsPlaces: boolean;
  /** When false, `createPlace` fails validation (i.e. every known server). */
  supportsCreatePlace: boolean;
  /** When false, a search with `excludeEventTypes` fails validation (a Memory from before it). */
  supportsExcludeEventTypes: boolean;
  close: () => Promise<void>;
}

/** What a Memory from before `excludeEventTypes` answers a query that names it (graphql-js 16). */
export const OLDER_MEMORY =
  'Field "excludeEventTypes" is not defined by type "SearchInput". Did you mean "excludeTypes", "eventTypes", or "includeTypes"?';

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

/** Apply the `search(input:{…})` filters CI-Server applies server-side. */
function matches(e: FakeEvent, v: Record<string, unknown>): boolean {
  if (e.deleted) return false;
  const hasLocation = v.hasLocation;
  const located = !!e.locationCoordinates;
  if (hasLocation === true && !located) return false;
  if (hasLocation === false && located) return false;

  const types = v.eventTypes as string[] | null | undefined;
  if (Array.isArray(types) && types.length && !types.includes(e.eventType ?? 'event')) return false;
  const leftOut = v.excludeEventTypes as string[] | null | undefined;
  if (Array.isArray(leftOut) && leftOut.length && leftOut.includes(e.eventType ?? 'event')) return false;

  const start = v.startTime as string | undefined;
  const end = v.endTime as string | undefined;
  if (start && (!e.startTime || e.startTime < start)) return false;
  if (end && (!e.startTime || e.startTime > end)) return false;

  const bbox = v.bbox as number[] | undefined;
  if (Array.isArray(bbox) && bbox.length === 4) {
    const c = e.locationCoordinates?.coordinates;
    if (!c) return false;
    const [lon, lat] = c;
    const [w, s, ee, n] = bbox as [number, number, number, number];
    if (lat < s || lat > n) return false;
    // West > east means the box crosses the antimeridian.
    if (w <= ee ? lon < w || lon > ee : lon < w && lon > ee) return false;
  }
  return true;
}

/** The `EventType` projection, minus anything the selection didn't ask for. */
function project(e: FakeEvent, query: string): unknown {
  const { eventType, metadata, sourceId, deleted: _deleted, ...rest } = e;
  return {
    node: {
      __typename: 'EventType',
      ...rest,
      ...(/^\s*eventType$/m.test(query) ? { eventType: eventType ?? 'event' } : {}),
      ...(/^\s*sourceId$/m.test(query) ? { sourceId: sourceId ?? null } : {}),
      ...(/\bmetadata\b/.test(query) ? { metadata: metadata ?? null } : {}),
    },
    cursor: `c:${e.id}`,
  };
}

export async function startFakeMemory(init: Partial<FakeMemoryServer> = {}): Promise<FakeMemoryServer> {
  const state: FakeMemoryServer = {
    url: '',
    events: init.events ?? [],
    places: init.places ?? [],
    knownPlaces: init.knownPlaces === undefined ? [] : init.knownPlaces,
    knownPlaceCandidates: init.knownPlaceCandidates ?? [],
    visitSearches: [],
    created: [],
    searches: [],
    mode: init.mode ?? 'ok',
    supportsMetadata: init.supportsMetadata ?? true,
    supportsPlaces: init.supportsPlaces ?? true,
    supportsCreatePlace: init.supportsCreatePlace ?? false,
    supportsExcludeEventTypes: init.supportsExcludeEventTypes ?? true,
    close: async () => {},
  };

  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { query = '', variables = {} } = JSON.parse(body || '{}') as {
      query?: string;
      variables?: Record<string, unknown>;
    };
    const send = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };
    const gqlError = (message: string) => send(400, { errors: [{ message }] });

    if (state.mode === 'unauth') return send(401, { errors: [] });
    if (state.mode === 'echoauth') {
      // A server that quotes the request's Authorization header back in its
      // error — the way a credential ends up on screen if nobody scrubs it.
      return gqlError(`Rejected credential: ${req.headers.authorization ?? '(none)'}`);
    }

    const wantsMetadata = /\bmetadata\b/.test(query);
    const isSearch = /\bsearch\s*\(/.test(query);
    const isPlaces = /\bplaces\s*\(/.test(query);
    const isCreateEvent = /createEvent\s*\(/.test(query);
    const isUpdateEvent = /updateEvent\s*\(/.test(query);
    const isRestoreEvent = /restoreEvent\s*\(/.test(query);
    const isCreatePlace = /createPlace\s*\(/.test(query);

    if (isCreatePlace) {
      if (!state.supportsCreatePlace) return gqlError('Cannot query field "createPlace" on type "Mutation".');
      const input = (variables.input ?? {}) as { name?: string };
      return send(200, { data: { createPlace: { id: `pl${state.places.length + 1}`, name: input.name } } });
    }

    if (isCreateEvent) {
      const input = variables.input as Record<string, unknown>;
      const sent = input as Partial<FakeEvent>;
      const found = state.events.find((e) => e.sourceSystem === sent.sourceSystem && e.sourceId === sent.sourceId);
      const row: FakeEvent = found ?? {
        id: `ev${state.created.length + 1}`,
        description: sent.description,
        sourceSystem: sent.sourceSystem,
        sourceId: sent.sourceId,
        eventType: sent.eventType ?? 'event',
        metadata: sent.metadata ?? null,
        timeSource: 'source',
      };
      Object.assign(row, { title: sent.title ?? row.title, startTime: sent.startTime, endTime: sent.endTime });
      if (!row.location || row.metadata?.promote) {
        Object.assign(row, { locationName: sent.locationName, locationCoordinates: sent.locationCoordinates ?? null });
      }
      if (!found) {
        state.events.push(row);
        state.created.push({ input, id: row.id });
      }
      return send(200, { data: { createEvent: {
        id: row.id, title: row.title, startTime: row.startTime, ...(wantsMetadata ? { metadata: row.metadata } : {}),
        ...(/\bdescription\b/.test(query) ? { description: row.description ?? null } : {}),
        ...(/\beventType\b/.test(query) ? { eventType: row.eventType } : {}),
      } } });
    }

    if (isUpdateEvent) {
      const { id, description, eventType, metadata } = variables.input as FakeEvent;
      const row = state.events.find((e) => e.id === id && !e.deleted);
      if (row && description != null) row.description = description.trim() ? description : undefined;
      if (row && eventType) row.eventType = eventType;
      if (row && metadata) row.metadata = metadata;
      return send(200, { data: { updateEvent: row ? { id } : null } });
    }

    if (isRestoreEvent) {
      const { id } = variables.input as FakeEvent;
      const row = state.events.find((e) => e.id === id && e.deleted);
      if (row) row.deleted = false;
      return send(200, { data: { restoreEvent: row ? { id } : null } });
    }

    if (isPlaces) {
      if (!state.supportsPlaces) return gqlError('Cannot query field "places" on type "Query".');
      const first = num(variables.first) ?? 200;
      const after = variables.after as string | undefined;
      const start = after ? state.places.findIndex((p) => `c:${p.id}` === after) + 1 : 0;
      const slice = state.places.slice(start, start + first);
      const last = slice[slice.length - 1];
      return send(200, {
        data: {
          places: {
            totalCount: state.places.length,
            pageInfo: { hasNextPage: start + first < state.places.length, endCursor: last ? `c:${last.id}` : null },
            edges: slice.map((p) => ({ cursor: `c:${p.id}`, node: p })),
          },
        },
      });
    }

    if (/\bknownPlaceCandidates\b/.test(query)) return send(200, { data: { knownPlaceCandidates: state.knownPlaceCandidates } });
    if (/\bknownPlaces\b/.test(query)) {
      if (!state.knownPlaces) return gqlError('Cannot query field "knownPlaces" on type "Query".');
      return send(200, { data: { knownPlaces: state.knownPlaces } });
    }
    // Memory finds a name in `places` anywhere in the name of the place.
    if (/AtlasPrivateVisits/.test(query)) {
      state.visitSearches.push(variables);
      const visits = state.events.filter((e) => !e.deleted && e.eventType === 'visit' && e.locationCoordinates &&
        /home|work/i.test(`${e.locationName ?? ''} ${e.location?.name ?? ''}`));
      return send(200, { data: { search: {
        pageInfo: { hasNextPage: false, endCursor: null },
        edges: visits.map((e) => ({ node: { __typename: 'EventType', id: e.id, eventType: e.eventType, title: e.title ?? null,
          locationCoordinates: e.locationCoordinates, sourceSystem: e.sourceSystem ?? null } })),
      } } });
    }

    if (!isSearch) return gqlError(`Unknown operation in: ${query.slice(0, 40)}`);

    state.searches.push(variables);
    if (/\bexcludeEventTypes\b/.test(query) && !state.supportsExcludeEventTypes) {
      return gqlError(OLDER_MEMORY);
    }
    if (wantsMetadata && !state.supportsMetadata) {
      return gqlError('Cannot query field "metadata" on type "EventType". Did you mean "mediaUrl"?');
    }

    if (state.mode === 'empty') {
      // Byte for byte what a Memory server answers when nothing matches.
      return send(200, { data: { search: { totalCount: 0, pageInfo: { hasNextPage: false, endCursor: null }, edges: [] } } });
    }
    if (state.mode === 'malformed') {
      // A proxy/older server that answers with a shape the client didn't expect:
      // `search` present but empty, `edges` not an array, `pageInfo` missing.
      return send(200, { data: { search: { edges: 'not-an-array', totalCount: 'lots' } } });
    }
    if (state.mode === 'stuck') {
      // Claims another page forever and never advances the cursor.
      const e = state.events[0];
      return send(200, {
        data: {
          search: {
            totalCount: 9999,
            pageInfo: { hasNextPage: true, endCursor: 'always-the-same' },
            edges: e ? [project(e, query)] : [],
          },
        },
      });
    }

    const rows = state.events.filter((e) => matches(e, variables));
    // The real server clamps `first` to 100 and says nothing about it.
    const first = Math.min(num(variables.first) ?? 100, 100);
    const after = variables.after as string | undefined;
    const start = after ? rows.findIndex((e) => `c:${e.id}` === after) + 1 : 0;
    const slice = rows.slice(start, start + first);
    const last = slice[slice.length - 1];
    return send(200, {
      data: {
        search: {
          totalCount: rows.length,
          pageInfo: { hasNextPage: start + first < rows.length, endCursor: last ? `c:${last.id}` : null },
          edges: slice.map((e) => project(e, query)),
        },
      },
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  state.url = `http://127.0.0.1:${port}`;
  state.close = () => new Promise<void>((resolve) => { server.close(() => resolve()); });
  return state;
}

/** A media path as CI-Server signs it: without the `/static` its gateway serves it under. */
export const signedPath = (n: number) =>
  `/companion/00000000-0000-4000-8000-${String(n).padStart(12, '0')}?X-Amz-Expires=300&X-Amz-Signature=s${n}`;

/** A located photo memory. */
export function photoEvent(i: number, over: Partial<FakeEvent> = {}): FakeEvent {
  return {
    id: `e${i}`,
    title: `Memory ${i}`,
    startTime: new Date(Date.parse('2019-06-01T00:00:00Z') + i * 3_600_000).toISOString(),
    locationCoordinates: { type: 'Point', coordinates: [-122.4 + i * 0.001, 37.77 + i * 0.001] },
    participantEntityIds: [`person-${i % 3}`],
    mediaContentType: 'image/jpeg',
    previewUrl: signedPath(2 * i),
    mediaUrl: signedPath(2 * i + 1),
    mediaWidth: 4032,
    mediaHeight: 3024,
    timeSource: 'source',
    eventType: 'photo',
    ...over,
  };
}

/** A Google Timeline visit as Memory's importer writes it: located, with a start and an end. */
export function visitEvent(i: number, over: Partial<FakeEvent> = {}): FakeEvent {
  const start = Date.parse('2019-06-01T00:00:00Z') + i * 1_800_000;
  return {
    id: `v${i}`,
    title: i % 7 === 0 ? 'Home' : `Cafe ${i}`,
    startTime: new Date(start).toISOString(),
    endTime: new Date(start + 1_200_000).toISOString(),
    // Made-up points in Lisbon.
    locationCoordinates: { type: 'Point', coordinates: [-9.14 + (i % 40) * 0.001, 38.71 + (i % 25) * 0.001] },
    sourceSystem: 'google_timeline',
    timeSource: 'source',
    eventType: 'visit',
    ...over,
  };
}

/** A located memory with no media at all — the dominant shape in a real
 *  archive (calendar entries, trips, orders). */
export function markerEvent(i: number, over: Partial<FakeEvent> = {}): FakeEvent {
  return {
    id: `m${i}`,
    title: `Visit ${i}`,
    startTime: new Date(Date.parse('2019-06-01T00:00:00Z') + i * 7_200_000).toISOString(),
    locationCoordinates: { type: 'Point', coordinates: [-122.5 + i * 0.01, 37.7 + i * 0.01] },
    category: 'calendar',
    timeSource: 'source',
    eventType: 'event',
    ...over,
  };
}
