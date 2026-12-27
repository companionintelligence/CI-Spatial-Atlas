/**
 * Companion Memory v1 read contract. This small client ships with both Compass
 * and Atlas so neither app needs the other installed. No cookie, shared key,
 * URL credential, media or persistent cache is part of this path.
 */
export interface Pair { before: string; after: string; revisions?: { before: number; after: number } }
export class StaleSelection extends Error {}
export interface Observation {
  objectId: string;
  label: string;
  confirmed: boolean;
  positionM: [number, number, number] | null;
  accuracyM: number | null;
  earth: { lat: number; lng: number; approximate: boolean; accuracyM: number | null } | null;
  evidenceId: string | null;
}
export interface VisitHeading {
  placeId: string;
  placeName: string;
  roomId: string;
  roomName: string;
  visitId: string;
  observedAt: string;
  revision: number;
}
export interface Visit extends VisitHeading {
  frameId: string | null;
  aligned: boolean;
  objects: Observation[];
}
export interface Change {
  objectId: string;
  label: string;
  status: 'moved' | 'within_error' | 'unverified' | 'only_before' | 'only_after';
  distanceM: number | null;
}
export interface Comparison { before: Visit; after: Visit; changes: Change[] }
interface Summary extends VisitHeading { objectCount: number }
interface Page { visits: (Visit | Summary)[]; nextCursor: string | null }

/** Accept no selectors besides a pair of opaque IDs. Never widen a malformed link to a listing. */
export function readPair(hash: string): Pair | null {
  if (hash === '#spatial' || hash === '') return null;
  const match = /^#spatial\?before=([a-f0-9]{32})&after=([a-f0-9]{32})$/.exec(hash);
  if (!match || match[1] === match[2]) throw new Error('Invalid visit link');
  return { before: match[1], after: match[2] };
}

const id = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{32}$/.test(s);
const label = (s: unknown) => typeof s === 'string' && s.length > 0 && s.length <= 160 &&
  s.trim() === s && !/[\p{Cc}\p{Cs}]/u.test(s);
const bounded = (value: number, limit: number) => Number.isFinite(value) && Math.abs(value) <= limit;
const accuracy = (value: number | null) => value === null || (bounded(value, 1e6) && value >= 0);

function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid spatial record');
}

function checkHeading(v: VisitHeading) {
  requireValid(v && id(v.visitId) && id(v.roomId) && id(v.placeId) && label(v.placeName) && label(v.roomName));
  requireValid(Number.isInteger(v.revision) && v.revision > 0 && v.revision <= 2147483647);
  requireValid(typeof v.observedAt === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(v.observedAt)
    && Number.isFinite(Date.parse(v.observedAt)) && new Date(v.observedAt).toISOString().slice(0, 19) === v.observedAt.slice(0, 19));
}

function checkVisit(v: Visit) {
  checkHeading(v);
  requireValid(typeof v.aligned === 'boolean' && (id(v.frameId) || (!v.aligned && v.frameId === null)));
  requireValid(Array.isArray(v.objects) && v.objects.length <= 200);
  const seen = new Set<string>();
  for (const o of v.objects) {
    requireValid(o && id(o.objectId) && !seen.has(o.objectId) && label(o.label) && typeof o.confirmed === 'boolean');
    seen.add(o.objectId);
    requireValid(o.evidenceId === null || id(o.evidenceId));
    requireValid(accuracy(o.accuracyM) && (o.positionM === null ||
      (Array.isArray(o.positionM) && o.positionM.length === 3 && o.positionM.every(x => bounded(x, 1e6)))));
    const p = o.earth;
    requireValid(p === null || (p && bounded(p.lat, 90) && bounded(p.lng, 180) &&
      typeof p.approximate === 'boolean' && accuracy(p.accuracyM) && (p.approximate || p.accuracyM !== null)));
  }
}

/** Reduce legacy full responses immediately. A broken summary never causes a retry for full visits. */
function pickerHeading(v: Visit | Summary, summary: boolean): VisitHeading {
  if (summary) {
    checkHeading(v);
    requireValid('objectCount' in v && Number.isInteger(v.objectCount) && v.objectCount >= 0 && v.objectCount <= 200);
    requireValid(!('objects' in v) && !('aligned' in v) && !('frameId' in v));
  } else {
    requireValid(v && 'objects' in v);
    checkVisit(v);
  }
  const { visitId, observedAt, revision, placeId, placeName, roomId, roomName } = v;
  return { visitId, observedAt, revision, placeId, placeName, roomId, roomName };
}

export function verifyComparison(result: Comparison, requested: Pair): Comparison {
  const { before, after, changes } = result;
  checkVisit(before);
  checkVisit(after);
  requireValid(before.visitId === requested.before && after.visitId === requested.after &&
    before.placeId === after.placeId && before.roomId === after.roomId &&
    Date.parse(before.observedAt) < Date.parse(after.observedAt));
  if (requested.revisions && (requested.revisions.before !== before.revision ||
      requested.revisions.after !== after.revision)) throw new StaleSelection();
  const left = new Map(before.objects.map(o => [o.objectId, o]));
  const right = new Map(after.objects.map(o => [o.objectId, o]));
  const remaining = new Set([...left.keys(), ...right.keys()]);
  requireValid(Array.isArray(changes) && changes.length <= remaining.size);
  for (const change of changes) {
    const { objectId, status, distanceM } = change;
    requireValid(remaining.delete(objectId) && label(change.label));
    const a = left.get(objectId);
    const b = right.get(objectId);
    requireValid(change.label === (b ?? a)?.label);
    if (!a || !b) {
      requireValid(distanceM === null && status === (a ? 'only_before' : 'only_after'));
    } else if (!before.aligned || !after.aligned || before.frameId !== after.frameId ||
      !a.confirmed || !b.confirmed || !a.positionM || !b.positionM || a.accuracyM === null || b.accuracyM === null) {
      requireValid(distanceM === null && status === 'unverified');
    } else {
      requireValid(distanceM !== null && Number.isFinite(distanceM) && distanceM >= 0);
      const distance = Math.hypot(...a.positionM.map((value, i) => value - b.positionM![i]));
      const moved = distance >= 0.15 && distance > a.accuracyM + b.accuracyM;
      requireValid(Math.abs(distance - distanceM) <= 1e-12 * Math.max(1, distance) &&
        status === (moved ? 'moved' : 'within_error'));
    }
  }
  requireValid(!remaining.size);
  return result;
}

export interface Identity {
  api: string;
  bearer: string;
  current: () => boolean;
}

export class AccessError extends Error {}
export class NotAvailable extends Error {}

/** Bind all requests in a view to one exact user and stop on any change. */
export async function openReview(identity: Identity, signal: AbortSignal) {
  const url = new URL(identity.api);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  requireValid((url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
    !url.search && !url.hash && !url.username && !url.password && !!identity.bearer);
  const base = url.href.replace(/\/+$/, '').replace(/\/graphql$/, '') + '/v1/spatial';
  function guard() {
    if (signal.aborted || !identity.current()) throw new AccessError();
  }
  async function get<T>(route: string, account?: string): Promise<T> {
    guard();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.addEventListener('abort', cancel, { once: true });
    const deadline = setTimeout(cancel, 15000);
    try {
      const res = await fetch(base + route, {
        signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: {
          Accept: 'application/json',
          Authorization: 'Bearer ' + identity.bearer,
          ...(account ? { 'X-Spatial-Account': account } : {}),
        },
      });
      guard();
      if (res.status === 401 || res.status === 403) throw new AccessError();
      if (res.status === 404 || res.status === 410) throw new NotAvailable();
      requireValid(res.ok && /^application\/json\b/i.test(res.headers.get('content-type') ?? ''));
      const json = await res.json();
      guard();
      return json;
    } finally {
      signal.removeEventListener('abort', cancel);
      clearTimeout(deadline);
    }
  }
  const session = await get<{accountId: string; canRead: boolean; canSummarize?: boolean; version: number}>('/session');
  if (session.version !== 1 || session.canRead !== true || typeof session.accountId !== 'string' ||
      !/^[0-9a-zA-Z_-]{1,128}$/.test(session.accountId)) throw new AccessError();
  requireValid(session.canSummarize === undefined || typeof session.canSummarize === 'boolean');
  const summary = session.canSummarize === true;
  return {
    host: url.host,
    async list(cursor?: string) {
      const query = new URLSearchParams({ limit: '10' });
      if (summary) query.set('summary', '1');
      if (cursor) query.set('cursor', cursor);
      const page = await get<Page>('/visits?' + query, session.accountId);
      requireValid(Array.isArray(page.visits) && page.visits.length <= 10);
      requireValid(page.nextCursor === null || (typeof page.nextCursor === 'string' &&
        page.nextCursor.length > 0 && page.nextCursor.length <= 2048 && page.nextCursor !== cursor));
      return { visits: page.visits.map(v => pickerHeading(v, summary)), nextCursor: page.nextCursor };
    },
    async compare(pair: Pair) {
      requireValid(id(pair.before) && id(pair.after) && pair.before !== pair.after);
      const query = new URLSearchParams({ before: pair.before, after: pair.after });
      return verifyComparison(await get<Comparison>('/compare?' + query, session.accountId), pair);
    },
  };
}
