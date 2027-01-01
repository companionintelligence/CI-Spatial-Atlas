/**
 * Home and work and the copies of a story that leave Atlas without them.
 *
 * Google Timeline marks which places are somebody's home and workplace and a journey made from it
 * easily starts and ends at their front door. So whatever Atlas publishes, shares or downloads leaves
 * out the stops, pictures and pins near those places and cuts recorded routes short of them, unless the
 * person put a stop back on purpose. The draft and the person's own view keep everything.
 *
 * Where home and work are comes from Companion Memory: its known places of kind `home` or `work`, and
 * every Google Timeline visit titled exactly `Home` or `Work`. A `history` sign-in may read both
 * (`historyScope.ts` in Companion Memory), so every way Atlas connects can ask.
 *
 * The rule is about the place, not where a thing came from: a photo taken at home is left out like the
 * Timeline visit there.
 */
import type { Item, Scene, Story } from './schema.js';
import { readGeoJsonPoint } from './memory.js';
import { instantMs } from './normalize.js';

export type PrivateKind = 'home' | 'work';

export interface PrivatePlace {
  kind: PrivateKind;
  lat: number;
  lon: number;
}

/**
 * Metres around home or work in which a stop is left out and a route is cut.
 *
 * A photo taken indoors can be 50 to 100 m off and Google puts a Home visit where it thinks the
 * building is, sometimes on the house next door. 300 m covers both with room to spare. It is about three
 * city blocks, so a route cut at its edge ends a few streets away instead of at the door. A café two
 * streets away is left out as well and the person can put it back.
 */
export const PRIVATE_RADIUS_M = 300;

/** What a left-out thing was, for the words that say so. */
export type LeftOutKind = 'stop' | 'photo' | 'video' | 'pin' | 'note' | 'drawing' | 'route';

export interface LeftOut {
  /** What goes into the put-back list to keep it in the copy. A route's is `<id>@home` or `<id>@work`. */
  key: string;
  kind: LeftOutKind;
  place: PrivateKind;
  title?: string;
}

export interface SharedCopy<S extends Story = Story> {
  /** What may leave Atlas. */
  story: S;
  /** Near home or work and not in the copy. */
  leftOut: LeftOut[];
  /** Near home or work and in the copy because the person put it back. */
  putBack: LeftOut[];
}

const EARTH_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;
/** Degrees of latitude that are surely farther than any radius used here. Spares most points the exact distance. */
const FAR_DEG = 0.05;

interface LatLon { lat: number; lon: number }

function metres(a: LatLon, b: LatLon): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

const located = (p: Partial<LatLon> | null | undefined): p is LatLon =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon);

/** The kind of the private place within `radius` of the point, if there is one. */
function placeNear(point: LatLon, places: readonly PrivatePlace[], radius: number): PrivateKind | undefined {
  for (const place of places) {
    if (Math.abs(place.lat - point.lat) < FAR_DEG && metres(place, point) <= radius) return place.kind;
  }
  return undefined;
}

/**
 * Whether the straight line between two points passes within `radius` of the place. Two samples of a
 * sparse recording can lie on either side of a house and the line drawn between them runs past its door.
 */
function lineNear(a: LatLon, b: LatLon, place: PrivatePlace, radius: number): boolean {
  // Metres east and north of the place, which is flat enough over a few kilometres.
  const east = (p: LatLon) => rad(((p.lon - place.lon + 540) % 360) - 180) * EARTH_M * Math.cos(rad(place.lat));
  const north = (p: LatLon) => rad(p.lat - place.lat) * EARTH_M;
  const [ax, ay, bx, by] = [east(a), north(a), east(b), north(b)];
  const [dx, dy] = [bx - ax, by - ay];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / length)) : 0;
  return Math.hypot(ax + t * dx, ay + t * dy) <= radius;
}

/**
 * The pieces of a path that stay away from the places and which kinds of place it came near. A piece of
 * a single point draws nothing, so it goes as well. Undefined pieces when the path keeps away from all of them.
 */
function cut<T extends LatLon>(path: readonly T[], places: readonly PrivatePlace[], radius: number) {
  const kinds = new Set<PrivateKind>();
  const pieces: T[][] = [];
  let piece: T[] = [];
  const close = () => {
    if (piece.length > 1) pieces.push(piece);
    piece = [];
  };
  for (const point of path) {
    const at = located(point) ? placeNear(point, places, radius) : undefined;
    if (at) {
      kinds.add(at);
      close();
      continue;
    }
    const last = piece[piece.length - 1];
    const passed = last && located(last) && located(point)
      ? places.find((place) => place.lat > Math.min(last.lat, point.lat) - FAR_DEG && place.lat < Math.max(last.lat, point.lat) + FAR_DEG
        && lineNear(last, point, place, radius))
      : undefined;
    if (passed) {
      kinds.add(passed.kind);
      close();
    }
    piece.push(point);
  }
  close();
  return { kinds, pieces: kinds.size ? pieces : undefined };
}

const POSITIONED: Record<string, LeftOutKind> = {
  photo: 'photo', video: 'video', marker: 'pin', note: 'note', model: 'pin', splat: 'pin', tileset: 'pin',
};

function cameraPoint(camera: Scene['camera']): LatLon | undefined {
  const point = camera?.location ?? (camera ? { lat: camera.lat, lon: camera.lon } : undefined);
  return located(point) ? point : undefined;
}

const refsOf = (scene: Scene): string[] => [...(scene.mediaIds ?? []), ...(scene.itemIds ?? []), ...(scene.items ?? [])];

const titled = (title: string | undefined) => (title?.trim() ? { title: title.trim() } : {});

/**
 * The story as it may leave Atlas: without what is near home or work, unless its key is in `putBack`.
 *
 * - A stop (scene) goes when its camera is near one, or when all it shows does. One that is put back keeps
 *   what it shows.
 * - A photo, video, pin or note goes when it is near one. So does a drawn area with a corner near one.
 * - A recorded route or drawn line is cut where it comes near one: at either end and where it passes by.
 *   The pieces that are left are separate routes, so no line is drawn across the gap.
 * - The next stop loses its travel choice when the one before it went, since that leg is not there now.
 * - The story's own camera and cover go when they show what went.
 *
 * `sharing`, where a server keeps the places and the person's choices, is never in the copy. It would say
 * which of the stops in it are somebody's home.
 *
 * Without places, the story is given back as it is (only without `sharing`), so a journey that has no stop
 * near home or work leaves exactly as before.
 */
export function sharedCopy<S extends Story>(
  story: S,
  places: readonly PrivatePlace[],
  putBack: Iterable<string> = [],
  radius = PRIVATE_RADIUS_M,
): SharedCopy<S> {
  const { sharing: _sharing, ...rest } = story as S & { sharing?: unknown };
  const base = ('sharing' in story ? rest : story) as S;
  const zones = places.filter(located);
  if (!zones.length) return { story: base, leftOut: [], putBack: [] };

  const chosen = new Set(putBack);
  const near = (point: LatLon | undefined) => (point ? placeNear(point, zones, radius) : undefined);

  // Where each located thing is, if that is near home or work.
  const thingPlace = new Map<string, PrivateKind>();
  const thingWhat = new Map<string, Omit<LeftOut, 'key' | 'place'>>();
  for (const media of story.media ?? []) {
    const at = located(media.location) ? near(media.location) : undefined;
    if (!at) continue;
    thingPlace.set(media.id, at);
    thingWhat.set(media.id, { kind: media.kind === 'video' ? 'video' : 'photo', ...titled(media.caption ?? media.locationName) });
  }
  for (const item of story.items ?? []) {
    let at: PrivateKind | undefined;
    if (item.type === 'polygon') at = [...item.positions, ...(item.holes ?? []).flat()].map(near).find(Boolean);
    else if (item.type !== 'track' && item.type !== 'line') at = located(item.position) ? near(item.position) : undefined;
    if (!at) continue;
    thingPlace.set(item.id, at);
    thingWhat.set(item.id, { kind: item.type === 'polygon' ? 'drawing' : POSITIONED[item.type] ?? 'pin', ...titled(item.title ?? item.placeName) });
  }

  // Stops. One that is put back keeps what it shows.
  const leftOut: LeftOut[] = [];
  const keptOnPurpose: LeftOut[] = [];
  const goneScenes = new Set<string>();
  const shownByGone = new Set<string>();
  const keptWithStop = new Set<string>();
  for (const scene of story.scenes) {
    const refs = refsOf(scene);
    const at = near(cameraPoint(scene.camera))
      ?? (refs.length && refs.every((ref) => thingPlace.has(ref)) ? thingPlace.get(refs[0]!) : undefined);
    if (!at) continue;
    const entry: LeftOut = { key: scene.id, kind: 'stop', place: at, ...titled(scene.title ?? scene.place) };
    if (chosen.has(scene.id)) {
      keptOnPurpose.push(entry);
      refs.forEach((ref) => keptWithStop.add(ref));
    } else {
      leftOut.push(entry);
      goneScenes.add(scene.id);
      refs.forEach((ref) => shownByGone.add(ref));
    }
  }

  const goneThings = new Set<string>();
  for (const [id, place] of thingPlace) {
    if (keptWithStop.has(id)) continue;
    const entry: LeftOut = { key: id, place, ...thingWhat.get(id)! };
    if (chosen.has(id)) {
      keptOnPurpose.push(entry);
      continue;
    }
    goneThings.add(id);
    // Counted with its stop, which says "2 stops at Home" and not "2 stops and 2 photos".
    if (!shownByGone.has(id)) leftOut.push(entry);
  }

  // Routes, cut short of the places that are not put back for them.
  const items: Item[] = [];
  const pieceIds = new Map<string, string[]>();
  for (const item of story.items ?? []) {
    if (goneThings.has(item.id)) continue;
    if (item.type !== 'track' && item.type !== 'line') {
      items.push(item);
      continue;
    }
    const path = item.type === 'track' ? item.path : item.positions;
    const came = cut(path, zones, radius).kinds;
    const title = titled(item.title ?? item.placeName);
    for (const kind of came) {
      const entry: LeftOut = { key: `${item.id}@${kind}`, kind: 'route', place: kind, ...title };
      (chosen.has(entry.key) ? keptOnPurpose : leftOut).push(entry);
    }
    const avoid = zones.filter(({ kind }) => came.has(kind) && !chosen.has(`${item.id}@${kind}`));
    const { pieces } = avoid.length ? cut(path, avoid, radius) : { pieces: undefined };
    if (!pieces) {
      items.push(item);
      continue;
    }
    const ids = pieces.map((_, i) => (i ? `${item.id}~${i + 1}` : item.id));
    pieceIds.set(item.id, ids);
    pieces.forEach((piece, i) => items.push(item.type === 'track'
      ? { ...item, id: ids[i]!, path: piece as typeof item.path }
      : { ...item, id: ids[i]!, positions: piece as typeof item.positions }));
  }

  // The camera that the story opens with is no stop to put back. It goes when it looks at one of them.
  const viewGone = !!near(cameraPoint(story.view?.camera));
  if (!leftOut.length && !viewGone) return { story: base, leftOut, putBack: keptOnPurpose };

  const refsNow = (refs: string[] | undefined) => refs?.flatMap((ref) => (goneThings.has(ref) ? [] : pieceIds.get(ref) ?? [ref]));
  const scenes: Scene[] = [];
  for (const scene of story.scenes) {
    if (goneScenes.has(scene.id)) continue;
    const { travelFromPrevious, ...kept } = scene;
    const previous = scenes[scenes.length - 1];
    scenes.push({
      ...kept,
      ...(scene.mediaIds ? { mediaIds: refsNow(scene.mediaIds) } : {}),
      ...(scene.itemIds ? { itemIds: refsNow(scene.itemIds) } : {}),
      ...(scene.items ? { items: refsNow(scene.items) } : {}),
      // The leg from a stop that went is not there now and a choice for it would land on another.
      ...(travelFromPrevious && travelFromPrevious.fromId === previous?.id ? { travelFromPrevious } : {}),
    });
  }

  const media = story.media?.filter((item) => !goneThings.has(item.id));
  const goneUris = new Set((story.media ?? []).filter((item) => goneThings.has(item.id))
    .flatMap((item) => [item.uri, item.thumbnailUri ?? '']).filter(Boolean));
  const { view, cover, ...others } = base;
  const { camera: _camera, ...viewRest } = view ?? {};
  const copy = {
    ...others,
    ...(view ? { view: viewGone ? viewRest : view } : {}),
    ...(cover !== undefined && !goneUris.has(cover) ? { cover } : {}),
    ...(story.media ? { media } : {}),
    ...(story.items ? { items } : {}),
    scenes,
  };
  // Only things were taken out and routes cut, so the copy has the shape of the story it came from.
  return { story: copy as unknown as S, leftOut, putBack: keptOnPurpose };
}

/** Everything the story places, for the places that matter to it. */
function pointsOf(story: Story): LatLon[] {
  const points: LatLon[] = [];
  const add = (point: Partial<LatLon> | undefined) => { if (located(point)) points.push(point); };
  for (const media of story.media ?? []) add(media.location);
  for (const item of story.items ?? []) {
    if (item.type === 'track') item.path.forEach(add);
    else if (item.type === 'line' || item.type === 'polygon') item.positions.forEach(add);
    else if ('position' in item) add(item.position);
  }
  for (const scene of story.scenes) add(cameraPoint(scene.camera));
  add(cameraPoint(story.view?.camera));
  return points;
}

/** Home or work, when the point is near one of them. */
export function privatePlaceAt(point: Partial<LatLon> | undefined, places: readonly PrivatePlace[], radius = PRIVATE_RADIUS_M): PrivateKind | undefined {
  return located(point) ? placeNear(point, places.filter(located), radius) : undefined;
}

/** Whether the story places anything at all. One that does not has nothing to leave out. */
export const placesAnything = (story: Story): boolean => pointsOf(story).length > 0;

/**
 * The places within `metres` of something in the story. A server keeps these with a published story, so
 * that what is added to it later is left out as well and it keeps no home that the story is nowhere near.
 */
export function placesAround(places: readonly PrivatePlace[], story: Story, around = 50_000): PrivatePlace[] {
  const points = pointsOf(story);
  const degrees = around / 111_000 + 0.01;
  return places.filter((place) => points.some((point) => Math.abs(point.lat - place.lat) < degrees && metres(place, point) <= around));
}

// ---- Asking Companion Memory ------------------------------------------------

/** Memory's known places. Those of kind home and work are private here. */
export const KNOWN_PLACES_QUERY = /* GraphQL */ `
  query AtlasKnownPlaces {
    knownPlaces { id kind coordinates { lat lng } }
  }
`;

/**
 * Visits named Home or Work. Memory matches `places` as parts of a name (`%Home%`), so the exact title is
 * checked here. A `bbox` would not narrow this: Memory reads an area and place names as either one.
 */
export const PRIVATE_VISITS_QUERY = /* GraphQL */ `
  query AtlasPrivateVisits($first: Int = 100, $after: String, $startTime: String, $endTime: String) {
    search(input: {
      includeTypes: ["event"]
      eventTypes: ["visit"]
      places: ["Home", "Work"]
      hasLocation: true
      startTime: $startTime
      endTime: $endTime
      sortBy: "time"
      sortOrder: "desc"
      first: $first
      after: $after
    }) {
      pageInfo { hasNextPage endCursor }
      edges {
        node {
          __typename
          ... on EventType { id eventType title locationCoordinates sourceSystem }
        }
      }
    }
  }
`;

/** Sends one GraphQL operation to Companion Memory and resolves with its `data`. */
export type MemorySend = (query: string, variables: Record<string, unknown>) => Promise<unknown>;

/** The Memory importer of Google Timeline. */
export const TIMELINE_SOURCE = 'google_timeline';
const TITLES: Record<string, PrivateKind> = { Home: 'home', Work: 'work' };
/** Pages of 100 visits, newest first. Three years of daily Home and Work visits. */
const MAX_PAGES = 20;
const DAY_MS = 86_400_000;
/** Visits of one kind closer than this are one place. */
const SAME_PLACE_M = 25;

interface VisitNode {
  __typename?: string;
  eventType?: string | null;
  title?: string | null;
  locationCoordinates?: unknown;
  sourceSystem?: string | null;
}

interface VisitPage {
  search?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }; edges?: { node?: VisitNode }[] };
}

/** Thrown when Memory did not say where home and work are. A copy must not leave then. */
export class PrivatePlacesUnknown extends Error {}

function knownPlacesFrom(data: unknown): PrivatePlace[] {
  const list = (data as { knownPlaces?: unknown } | null)?.knownPlaces;
  if (!Array.isArray(list)) throw new PrivatePlacesUnknown('Companion Memory did not say where home and work are.');
  return list.flatMap((place: { kind?: unknown; coordinates?: { lat?: unknown; lng?: unknown } | null }) => {
    const kind = place?.kind;
    const { lat, lng } = place?.coordinates ?? {};
    return (kind === 'home' || kind === 'work') && typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)
      ? [{ kind, lat, lon: lng }] : [];
  });
}

function visitsFrom(page: VisitPage): PrivatePlace[] {
  return (page.search?.edges ?? []).flatMap(({ node }) => {
    const kind = node?.title ? TITLES[node.title] : undefined;
    if (node?.__typename !== 'EventType' || node.eventType !== 'visit' || node.sourceSystem !== TIMELINE_SOURCE || !kind) return [];
    const at = readGeoJsonPoint(node.locationCoordinates);
    return at ? [{ kind, lat: at.lat, lon: at.lon }] : [];
  });
}

/** The days the story is about, as ranges a day wider on each side. */
function windowsOf(story: Story): { startTime: string; endTime: string }[] {
  const times: number[] = [];
  const add = (time: unknown) => {
    const text = typeof time === 'string' ? time : (time as { at?: string; start?: string; end?: string; stop?: string } | undefined);
    for (const one of typeof text === 'string' ? [text] : [text?.at, text?.start, text?.end, text?.stop]) {
      const ms = one ? instantMs(one) : NaN;
      if (Number.isFinite(ms)) times.push(ms);
    }
  };
  for (const scene of story.scenes) add(scene.time);
  for (const media of story.media ?? []) add(media.capturedAt);
  for (const item of story.items ?? []) {
    add(item.time);
    if (item.type === 'track') [item.path[0], item.path[item.path.length - 1]].forEach((sample) => add(sample?.time));
  }
  times.sort((a, b) => a - b);
  const windows: [number, number][] = [];
  for (const ms of times) {
    const last = windows[windows.length - 1];
    if (last && ms - last[1] <= 2 * DAY_MS) last[1] = ms;
    else windows.push([ms, ms]);
  }
  return windows.map(([from, to]) => ({
    startTime: new Date(from - DAY_MS).toISOString(),
    endTime: new Date(to + DAY_MS).toISOString(),
  }));
}

/** The days that `privatePlacesFromMemory` asks about for this story, when it has to. The same days get the same answer. */
export const visitDays = (story: Story): string => JSON.stringify(windowsOf(story));

/** Home and work once each, however many visits were there. */
function distinct(places: PrivatePlace[]): PrivatePlace[] {
  const out: PrivatePlace[] = [];
  for (const place of places) {
    if (!out.some((one) => one.kind === place.kind && metres(one, place) <= SAME_PLACE_M)) out.push(place);
  }
  return out;
}

/**
 * Where home and work are, from Companion Memory: its known places and the Home and Work visits that
 * Google Timeline left there. Throws `PrivatePlacesUnknown`, or whatever `send` throws, when Memory could
 * not say. Nothing may leave then.
 *
 * The visits come newest first. When there are more than twenty pages of them, the days of the story are
 * asked for as well, which is where a stop at home would be: an old home is not among the newest visits.
 */
export async function privatePlacesFromMemory(send: MemorySend, story: Story): Promise<PrivatePlace[]> {
  const found = knownPlacesFrom(await send(KNOWN_PLACES_QUERY, {}));

  /** Whether all of them were read. */
  const visits = async (range: { startTime?: string; endTime?: string }): Promise<boolean> => {
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer = (await send(PRIVATE_VISITS_QUERY, { first: 100, after, ...range })) as VisitPage | null;
      if (!answer?.search) throw new PrivatePlacesUnknown('Companion Memory did not say where home and work are.');
      found.push(...visitsFrom(answer));
      const { hasNextPage, endCursor } = answer.search.pageInfo ?? {};
      if (!hasNextPage || !endCursor || !answer.search.edges?.length) return true;
      after = endCursor;
    }
    return false;
  };

  if (!(await visits({}))) {
    const windows = windowsOf(story);
    for (const range of windows) {
      if (!(await visits(range))) {
        throw new PrivatePlacesUnknown('Companion Memory has more Home and Work visits than Atlas can look through. Make the journey shorter.');
      }
    }
    if (!windows.length) {
      throw new PrivatePlacesUnknown('Companion Memory has more Home and Work visits than Atlas can look through. This story has no dates to narrow them.');
    }
  }
  return distinct(found);
}

// ---- Saying what was left out -----------------------------------------------

const PLACE_NAMES: Record<PrivateKind, string> = { home: 'Home', work: 'Work' };
const NOUNS: Record<Exclude<LeftOutKind, 'route'>, [string, string]> = {
  stop: ['stop', 'stops'], photo: ['photo', 'photos'], video: ['video', 'videos'], pin: ['pin', 'pins'],
  note: ['note', 'notes'], drawing: ['drawing', 'drawings'],
};

const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '');

/**
 * One line for each place, such as "2 stops at Home are left out." or, with `kept`, "2 stops at Home are
 * put back." A route says where it ends now.
 */
export function leftOutLines(entries: readonly LeftOut[], kept = false): { place: PrivateKind; text: string }[] {
  const lines: { place: PrivateKind; text: string }[] = [];
  for (const place of ['home', 'work'] as const) {
    const here = entries.filter((entry) => entry.place === place);
    if (!here.length) continue;
    const name = PLACE_NAMES[place];
    const counts = Object.entries(NOUNS).flatMap(([kind, [one, many]]) => {
      const n = here.filter((entry) => entry.kind === kind).length;
      return n ? [`${n} ${n === 1 ? one : many}`] : [];
    });
    const routes = here.filter((entry) => entry.kind === 'route').length;
    const things = counts.length
      ? `${listed(counts)} at ${name} ${counts.length === 1 && counts[0]!.startsWith('1 ') ? 'is' : 'are'} ${kept ? 'put back' : 'left out'}.`
      : '';
    const route = !routes ? ''
      : kept ? `${routes === 1 ? 'A route runs' : `${routes} routes run`} all the way to ${name}.`
        : `${routes === 1 ? 'A route stops' : `${routes} routes stop`} short of ${name}.`;
    lines.push({ place, text: [things, route].filter(Boolean).join(' ') });
  }
  return lines;
}

/** The keys to put back for one place: everything near it that was left out. */
export const keysAt = (entries: readonly LeftOut[], place: PrivateKind): string[] =>
  entries.filter((entry) => entry.place === place).map((entry) => entry.key);
