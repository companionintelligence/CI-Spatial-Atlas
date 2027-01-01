/**
 * Google Timeline's visits, for the layer that shows them. The globe's own load leaves them out
 * (`excludeEventTypes`, see `fetchMemoryStory`), because a Timeline import brings thousands and
 * the newest of them filled the whole cap before a single photo.
 *
 * The layer asks for the area on screen and the dates the person chose, with a cap of its own. It
 * reads with `LOCATED_HISTORY_QUERY_EXCLUDING`, which a `history` token may send too. That query
 * selects nothing such a token may not see. It leaves nothing out here: a Memory from before
 * `excludeEventTypes` refuses it, which is how the layer learns that such a Memory has its visits
 * among the memories.
 */
import { LOCATED_HISTORY_QUERY_EXCLUDING, readGeoJsonPoint, type GeoPoint } from '@companion-atlas/story';
import { MAX_PAGE_SIZE, leavesOutTimeline, memoryGraphQL, withoutTimeline, type MemorySource } from './client.js';

/** The most visits the layer draws at once. Zooming in brings the rest. */
export const TIMELINE_VISITS_CAP = 1000;

/** What Memory's Timeline importer calls a stay at a place. */
export const VISIT_EVENT_TYPE = 'visit';

export interface TimelineVisit {
  id: string;
  position: GeoPoint;
  /** The place's name, `Home` or `Work`, when the export had one. */
  title?: string;
  start?: string;
  end?: string;
}

export interface TimelineVisits {
  visits: TimelineVisit[];
  /** All the visits in the area and dates that were asked for. */
  total: number;
  /** Fewer are drawn than there are. */
  truncated: boolean;
  /** This Memory cannot tell visits from other memories yet, so the globe already has them. */
  unsupported: boolean;
}

/** Where and when to load visits: `[west, south, east, north]` in degrees and ISO times. */
export interface VisitsWindow {
  bbox?: [number, number, number, number];
  startTime?: string;
  endTime?: string;
}

export const NO_VISITS: TimelineVisits = { visits: [], total: 0, truncated: false, unsupported: false };

interface VisitNode {
  __typename?: string;
  id?: string;
  eventType?: string | null;
  title?: string | null;
  startTime?: string | null;
  endTime?: string | null;
  locationName?: string | null;
  locationCoordinates?: unknown;
  location?: { name?: string | null } | null;
}

interface SearchEnvelope {
  search?: {
    totalCount?: number;
    pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
    edges?: unknown[];
  };
}

/** The visits among search edges. One without a place or of another kind is left out. */
export function visitsFromEdges(edges: unknown[]): TimelineVisit[] {
  const out: TimelineVisit[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const node = (edge as { node?: VisitNode } | null)?.node;
    if (node?.__typename !== 'EventType' || !node.id || seen.has(node.id)) continue;
    if (node.eventType != null && node.eventType !== VISIT_EVENT_TYPE) continue;
    const position = readGeoJsonPoint(node.locationCoordinates);
    if (!position) continue;
    seen.add(node.id);
    const title = node.title || node.location?.name || node.locationName || undefined;
    out.push({
      id: node.id,
      position,
      ...(title ? { title } : {}),
      ...(node.startTime ? { start: node.startTime } : {}),
      ...(node.endTime ? { end: node.endTime } : {}),
    });
  }
  return out;
}

/**
 * Load the visits in an area and between two dates, the newest first, up to `cap`.
 *
 * A Memory from before `excludeEventTypes` already puts its visits among the memories, so the layer
 * loads none from it rather than drawing them twice. Atlas learns that from the first answer of such
 * a Memory and then sends it nothing more.
 */
export async function fetchTimelineVisits(
  src: MemorySource,
  area: VisitsWindow = {},
  opts: { cap?: number; signal?: AbortSignal } = {},
): Promise<TimelineVisits> {
  if (leavesOutTimeline(src) === false) return { ...NO_VISITS, unsupported: true };
  const cap = Math.max(1, opts.cap ?? TIMELINE_VISITS_CAP);
  const first = Math.min(MAX_PAGE_SIZE, cap);
  return withoutTimeline(src, async (exclude) => {
    if (!exclude) return { ...NO_VISITS, unsupported: true };
    const edges: unknown[] = [];
    let total = 0;
    let after: string | undefined;
    let pages = 0;
    do {
      const data = await memoryGraphQL<SearchEnvelope>(src, LOCATED_HISTORY_QUERY_EXCLUDING, {
        first, after,
        eventTypes: [VISIT_EVENT_TYPE],
        ...(area.startTime ? { startTime: area.startTime } : {}),
        ...(area.endTime ? { endTime: area.endTime } : {}),
        ...(area.bbox ? { bbox: area.bbox } : {}),
      }, { signal: opts.signal });
      const search = data?.search;
      if (typeof search?.totalCount === 'number') total = Math.max(total, search.totalCount);
      const page = Array.isArray(search?.edges) ? search.edges : [];
      edges.push(...page.slice(0, cap - edges.length));
      const info = search?.pageInfo;
      after = info?.hasNextPage && info.endCursor ? info.endCursor : undefined;
      pages += 1;
      if (page.length === 0) break;
    } while (after && edges.length < cap && pages < 50);
    const visits = visitsFromEdges(edges);
    total = Math.max(total, edges.length);
    return { visits, total, truncated: total > edges.length, unsupported: false };
  });
}

/**
 * The area a camera looks at, as `[west, south, east, north]` in degrees, from Cesium's view
 * rectangle (radians). Nothing when it sees the whole globe or across the date line: one box cannot
 * say that. No box at all asks for everywhere.
 */
export function viewBbox(
  rect: { west: number; south: number; east: number; north: number } | undefined,
): [number, number, number, number] | undefined {
  if (!rect) return undefined;
  // To the thousandth of a degree, outwards: the box holds all of the view. A street seen from close
  // by is not rounded to a line, which would ask for everywhere. The float noise of the trip through
  // radians is not a thousandth.
  const deg = (r: number, outwards: (x: number) => number) =>
    outwards(Math.round(r * 180 / Math.PI * 1e9) / 1e6) / 1000;
  const [west, south, east, north] = [
    Math.max(-180, deg(rect.west, Math.floor)), Math.max(-90, deg(rect.south, Math.floor)),
    Math.min(180, deg(rect.east, Math.ceil)), Math.min(90, deg(rect.north, Math.ceil)),
  ];
  if (![west, south, east, north].every(Number.isFinite)) return undefined;
  if (west >= east || south >= north) return undefined;
  if (east - west >= 359 && north - south >= 179) return undefined;
  return [west, south, east, north];
}
