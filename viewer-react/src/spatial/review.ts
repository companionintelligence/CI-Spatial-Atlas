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

/** Use the same movement rules for local files and the independent check of a Memory reply. */
function compareVisits(before: Visit, after: Visit): Change[] {
  checkVisit(before);
  checkVisit(after);
  requireValid(before.visitId !== after.visitId && before.placeId === after.placeId && before.roomId === after.roomId &&
    Date.parse(before.observedAt) < Date.parse(after.observedAt));
  const left = new Map(before.objects.map(o => [o.objectId, o]));
  const right = new Map(after.objects.map(o => [o.objectId, o]));
  return [...new Set([...left.keys(), ...right.keys()])].sort().map((objectId): Change => {
    const a = left.get(objectId);
    const b = right.get(objectId);
    const item = { objectId, label: (b ?? a)!.label };
    if (!a || !b) return { ...item, status: a ? 'only_before' : 'only_after', distanceM: null };
    if (!before.aligned || !after.aligned || before.frameId !== after.frameId ||
      !a.confirmed || !b.confirmed || !a.positionM || !b.positionM || a.accuracyM === null || b.accuracyM === null) {
      return { ...item, status: 'unverified', distanceM: null };
    }
    const [x, y, z] = a.positionM;
    const [u, v, w] = b.positionM;
    const distanceM = Math.hypot(x - u, y - v, z - w);
    const moved = distanceM >= 0.15 && distanceM > a.accuracyM + b.accuracyM;
    return { ...item, status: moved ? 'moved' : 'within_error', distanceM };
  });
}

export function verifyComparison(result: Comparison, requested: Pair): Comparison {
  const { before, after, changes } = result;
  const expected = new Map(compareVisits(before, after).map(change => [change.objectId, change]));
  requireValid(before.visitId === requested.before && after.visitId === requested.after);
  if (requested.revisions && (requested.revisions.before !== before.revision ||
      requested.revisions.after !== after.revision)) throw new StaleSelection();
  requireValid(Array.isArray(changes) && changes.length === expected.size);
  for (const { objectId, label, status, distanceM } of changes) {
    const claim = expected.get(objectId);
    requireValid(claim && expected.delete(objectId) && label === claim.label && status === claim.status);
    const distance = claim.distanceM;
    requireValid(distance === null ? distanceM === null : distanceM !== null && Number.isFinite(distanceM) && distanceM >= 0 &&
      Math.abs(distance - distanceM) <= 1e-12 * Math.max(1, distance));
  }
  return result;
}

function exactFields(item: object, keys: string[]) {
  requireValid(item && !Array.isArray(item) && Object.keys(item).length === keys.length &&
    keys.every(key => Object.prototype.hasOwnProperty.call(item, key)));
}

/** A file has no server authority. Reject extras at every level and derive all verdicts here. */
export async function readVisitFile(file: Blob): Promise<Comparison> {
  requireValid(file.size > 0 && file.size <= 1024 * 1024);
  const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
  return parseVisitPair(JSON.parse(text));
}

/** Apply the same strict shape and measurement checks to a structured clone. */
export function parseVisitPair(input: unknown): Comparison {
  const data = input as { schema: string; visits: Visit[] };
  exactFields(data, ['schema', 'visits']);
  requireValid(data.schema === 'companion.visits.v1' && Array.isArray(data.visits) && data.visits.length === 2);
  const [before, after] = data.visits;
  const changes = compareVisits(before, after);
  for (const visit of data.visits) {
    exactFields(visit, ['visitId', 'revision', 'placeId', 'placeName', 'roomId', 'roomName', 'observedAt', 'frameId', 'aligned', 'objects']);
    requireValid(!visit.observedAt.startsWith('0000') && !/\.\d{4,}Z$/.test(visit.observedAt));
    for (const item of visit.objects) {
      exactFields(item, ['objectId', 'label', 'confirmed', 'positionM', 'accuracyM', 'earth', 'evidenceId']);
      if (item.positionM) requireValid(Object.keys(item.positionM).length === 3 && [...item.positionM].every(Number.isFinite));
      if (item.earth) exactFields(item.earth, ['lat', 'lng', 'accuracyM', 'approximate']);
    }
    requireValid(Object.keys(visit.objects).length === visit.objects.length);
  }
  requireValid(Object.keys(data.visits).length === 2);
  return { before, after, changes };
}

export interface Identity {
  api: string;
  bearer: string;
  current: () => boolean;
}

export class AccessError extends Error {}
export class NotAvailable extends Error {}

interface PrivatePlace {
  name: string;
  revision: number;
  simulated: boolean;
  objects: { label: string; aliases: string[]; lastSeenRoom?: { room: string; capturedAt: string } }[];
}

// Keep the Place contract distinct from the map projection. If a server sends
// geometry, identifiers or a different shape, discard the entire response.
function privatePlace(data: PrivatePlace) {
  const fields = (value: object, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
  requireValid(data && fields(data, ['name', 'revision', 'simulated', 'objects']) &&
    label(data.name) && Number.isSafeInteger(data.revision) && data.revision > 0 &&
    typeof data.simulated === 'boolean' && Array.isArray(data.objects) && data.objects.length <= 5000);
  for (const object of data.objects) {
    requireValid(object && fields(object, ['label', 'aliases', 'lastSeenRoom']) &&
      label(object.label) && Array.isArray(object.aliases) && object.aliases.length <= 200 && object.aliases.every(label));
    const sighting = object.lastSeenRoom;
    if (sighting === undefined) continue;
    requireValid(sighting && fields(sighting, ['room', 'capturedAt']) && label(sighting.room) &&
      typeof sighting.capturedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(sighting.capturedAt) &&
      Number.isFinite(Date.parse(sighting.capturedAt)));
  }
  return data;
}

/** Bind all requests in a view to one exact user and stop on any change. */
export async function openReview(identity: Identity, signal: AbortSignal) {
  const url = new URL(identity.api);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  requireValid((url.protocol === 'https:' || (local && url.protocol === 'http:')) &&
    !url.search && !url.hash && !url.username && !url.password && !!identity.bearer);
  const base = url.href.replace(/\/+$/, '').replace(/\/graphql$/, '');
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
      const res = await fetch(base + (route.startsWith('/spaces/') ? '' : '/v1/spatial') + route, {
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
    async viewer(place: string) {
      requireValid(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(place));
      return privatePlace(await get<PrivatePlace>('/spaces/' + place + '/viewer', session.accountId));
    },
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
