/**
 * Companion Intelligence suite connectors.
 *
 * Companion Atlas plugs into the rest of the suite over HTTP/GraphQL + MCP and
 * Companion OIDC:
 *
 *   - CI-Server memory — the system of record for a user's geotagged media and
 *     life-log. Atlas pulls located memories to seed stories and writes finished
 *     stories back (`createEvent`). Real GraphQL transport lives in
 *     `./ci-memory-client.ts`; this class is the suite-facing facade.
 *   - OpenClaw / Hermes — agent + automation services in the suite. They are
 *     MCP *clients* of Atlas: they call the Atlas MCP tools to build views
 *     automatically. Atlas may also call back into them for enrichment.
 *
 * `CI_MEMORY_URL` (+ optional `CI_MEMORY_TOKEN` or `CI_MEMORY_API_KEY`, both
 * Hub-injectable), `OPENCLAW_URL`,
 * `HERMES_URL`, and the OIDC settings come from env (.env.default).
 */

import type { LegWindow, MemoryTrip, PrivatePlacesAnswer, RecordedLeg, Story } from '@companion-atlas/story';
import {
  queryJourney, queryLocatedMedia, queryPrivatePlaces, queryRecordedLegs, queryTrips, saveStoryMemory, type CiMemoryClientConfig, type JourneyAnswer,
} from './ci-memory-client.js';
import type { MediaItem } from './schema.js';

/** A photo or video in Memory. It is a source for `ingest()` as it is. */
export type MemoryRef = Pick<
  MediaItem,
  'id' | 'uri' | 'thumbnailUri' | 'kind' | 'caption' | 'capturedAt' | 'timeEstimated' | 'location' | 'sourceMemoryId'
>;

export interface MemoryQuery {
  /** Words to search for. */
  text?: string;
  bbox?: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
  /** A `stop` without a time of day means the end of that day, month or year. */
  timeRange?: { start: string; stop: string };
  /** 100 unless it says otherwise. */
  limit?: number;
}

/** Saving takes up to four requests, and somebody waits for the link meanwhile. */
const SAVE_TIMEOUT_MS = 10_000;

/**
 * Home and work are one request and the visits a page of 100 each, up to twenty pages and twenty more for
 * the days of the story. Each request gets this long and all of them together `PLACES_TOTAL_MS`. Nothing
 * is published until they come.
 */
const PLACES_TIMEOUT_MS = 10_000;
const PLACES_TOTAL_MS = 30_000;

/** Memory reads a day, month or year as its first moment and leaves out everything later. This is its last. */
function lastMoment(stop: string): string {
  const [year, month, day] = /^\d{4}(-\d\d){0,2}$/.test(stop) ? stop.split('-').map(Number) : [];
  if (!year) return stop;
  // `Date.UTC` goes on into the next month or year by itself.
  const next = day ? Date.UTC(year, month - 1, day + 1) : month ? Date.UTC(year, month) : Date.UTC(year + 1, 0);
  return new Date(next - 1).toISOString();
}

/** CI_MEMORY_URL may be a full GraphQL endpoint or a base origin. Resolve it to
 *  the GraphQL endpoint (proxy path `/api/graphql`, or a direct `…/graphql`). */
function graphqlEndpoint(base: string): string {
  const b = base.replace(/\/$/, '');
  return /\/graphql$/i.test(b) ? b : `${b}/api/graphql`;
}

/** Connector to CI-Server memory (the suite's media/life-log store). */
export class CiMemoryConnector {
  constructor(
    private readonly baseUrl = process.env.CI_MEMORY_URL ?? '',
    /** Optional service token (Hub-injected). Per-request Portal tokens take precedence. */
    private readonly serviceToken = process.env.CI_MEMORY_TOKEN ?? '',
    /** Optional service API key for CI-Server deployments using x-api-key. Only a request without a
     *  sign-in uses it: the stdio MCP server, and a development stack. */
    private readonly serviceApiKey = process.env.CI_MEMORY_API_KEY ?? '',
  ) {}

  get configured(): boolean {
    return this.baseUrl.length > 0;
  }

  private cfg(token?: string): CiMemoryClientConfig {
    const endpoint = graphqlEndpoint(this.baseUrl);
    let origin: string | undefined;
    try {
      origin = new URL(endpoint).origin;
    } catch {
      origin = undefined;
    }
    return {
      endpoint,
      origin,
      token: token || this.serviceToken || undefined,
      // The key opens the operator's memories, so it never goes along with somebody else's sign-in.
      apiKey: token ? undefined : this.serviceApiKey || undefined,
    };
  }

  /** Find located memories to seed a story, the newest first. */
  async query(q: MemoryQuery, token?: string): Promise<MemoryRef[]> {
    if (!this.configured) return [];
    const media = await queryLocatedMedia(this.cfg(token), {
      text: q.text,
      limit: q.limit,
      startTime: q.timeRange?.start,
      endTime: q.timeRange && lastMoment(q.timeRange.stop),
      bbox: q.bbox,
    });
    return media.map(({ id, uri, thumbnailUri, kind, caption, capturedAt, timeEstimated, location, sourceMemoryId }) => ({
      id, uri, thumbnailUri, kind, caption, capturedAt, timeEstimated, location, sourceMemoryId,
    }));
  }

  /** The trips that Google Timeline recognized, the newest first. None without a Memory. */
  async trips(token?: string): Promise<MemoryTrip[]> {
    if (!this.configured) return [];
    return queryTrips(this.cfg(token));
  }

  /** The stops of a journey over a time range, as `query` reads one. Null without a Memory. */
  async journey(timeRange: { start: string; stop: string }, token?: string): Promise<JourneyAnswer | null> {
    if (!this.configured) return null;
    return queryJourney(this.cfg(token), { start: timeRange.start, end: lastMoment(timeRange.stop) });
  }

  /**
   * The way the person went between two stops and how, as their location history in Memory has
   * it: one answer for each leg, in the same order. See `queryRecordedLegs`.
   */
  async recordedLegs(legs: readonly LegWindow[], token?: string): Promise<(RecordedLeg | null | undefined)[]> {
    if (!this.configured || legs.length === 0) return legs.map(() => undefined);
    return queryRecordedLegs(this.cfg(token), legs);
  }

  /** Resolve a `ci-memory://<id>` reference into a fetchable media URL. */
  async resolveMedia(_id: string, _token?: string): Promise<MediaItem | null> {
    if (!this.configured) return null;
    // A dedicated single-media lookup is a follow-up; the search query already
    // returns absolutized media/thumbnail URLs for the seeded set.
    return null;
  }

  /**
   * Home and work, for what a published story leaves out, with the homes and workplaces Memory guessed:
   * this server never signs in to Memory with a `history` grant. Null when this server has no Memory to ask.
   * Throws when Memory is there but does not say.
   */
  async privatePlaces(story: Story, token?: string): Promise<PrivatePlacesAnswer | null> {
    if (!this.configured) return null;
    const total = AbortSignal.timeout(PLACES_TOTAL_MS);
    return queryPrivatePlaces(this.cfg(token), story, () => AbortSignal.any([total, AbortSignal.timeout(PLACES_TIMEOUT_MS)]));
  }

  /** Persist a finished story back into memory. The same story again updates its event. */
  async saveStoryMemory(story: Story, shareUrl?: string, token?: string): Promise<{ id: string } | null> {
    if (!this.configured) return null;
    return saveStoryMemory({ ...this.cfg(token), signal: AbortSignal.timeout(SAVE_TIMEOUT_MS) }, story, shareUrl);
  }
}

/** Connector to OpenClaw (agent orchestration). Atlas is its MCP tool surface. */
export class OpenClawConnector {
  constructor(private readonly baseUrl = process.env.OPENCLAW_URL ?? '') {}
  get configured(): boolean {
    return this.baseUrl.length > 0;
  }
  /** Notify OpenClaw that a story is ready (e.g. to post/share it). There is no way to tell it yet. */
  async notifyStoryReady(_storyId: string, _publicUrl: string): Promise<void> {
    if (!this.configured) return;
  }
}

/** Connector to Hermes (messaging / delivery). */
export class HermesConnector {
  constructor(private readonly baseUrl = process.env.HERMES_URL ?? '') {}
  get configured(): boolean {
    return this.baseUrl.length > 0;
  }
  /** Deliver a published story link to a channel / recipient, and say whether it was sent.
   *  There is no way to send it yet. */
  async deliver(_publicUrl: string, _to: unknown): Promise<boolean> {
    return false;
  }
}

export interface SuiteConnectors {
  memory: CiMemoryConnector;
  openclaw: OpenClawConnector;
  hermes: HermesConnector;
}

export function createConnectors(): SuiteConnectors {
  return {
    memory: new CiMemoryConnector(),
    openclaw: new OpenClawConnector(),
    hermes: new HermesConnector(),
  };
}
