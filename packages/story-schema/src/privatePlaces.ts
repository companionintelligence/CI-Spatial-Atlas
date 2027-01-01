/**
 * Home and work and the copies of a story that leave Atlas without them.
 *
 * Google Timeline marks which places are somebody's home and workplace and a journey made from it
 * easily starts and ends at their front door. So whatever Atlas publishes, shares or downloads leaves
 * out the stops, pictures and pins near those places and cuts recorded routes short of them, unless the
 * person put a stop back on purpose. The draft and the person's own view keep everything.
 *
 * Where home and work are comes from Companion Memory: its known places of kind `home` or `work`, every
 * Google Timeline visit titled exactly `Home` or `Work` and, where the sign-in may read them, the homes and
 * workplaces Memory guessed but nobody confirmed yet. A `history` sign-in may read the first two
 * (`historyScope.ts` in Companion Memory), so every way Atlas connects can ask. Timeline visits are there
 * only once Memory imports Google Timeline with those titles.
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

/** What a left-out thing was, for the words that say so. A `way` is the recorded way between two stops. */
export type LeftOutKind = 'stop' | 'photo' | 'video' | 'pin' | 'note' | 'drawing' | 'route' | 'way';

export interface LeftOut {
  /**
   * What goes into the put-back list to keep it in the copy. A stop's says what it shows (`stop:<media ids>`,
   * or `stop@<lat>,<lon>@<time>` when it shows nothing), so that a stop that gets another id when the story
   * is composed again keeps its choice and no other stop takes it over. A photo's or pin's is its id. A
   * route's is `<id>@home` or `<id>@work`.
   */
  key: string;
  /** The stop, photo, pin or route in the story. */
  id: string;
  kind: LeftOutKind;
  place: PrivateKind;
  title?: string;
  /**
   * On a recorded way that was put back for `place`: the places it also comes near that are not put back.
   * A way goes whole, so it stays out until they are put back too.
   */
  stillOutFor?: PrivateKind[];
}

/** Left out because it was never checked against home and work (`SharedCopyOptions.checked`). */
export interface NotChecked {
  id: string;
  kind: LeftOutKind;
  title?: string;
}

export interface SharedCopy<S extends Story = Story> {
  /** What may leave Atlas. */
  story: S;
  /** Near home or work and not in the copy. */
  leftOut: LeftOut[];
  /** Near home or work and in the copy because the person put it back. */
  putBack: LeftOut[];
  /** Not in the copy because nobody knows yet whether it is near home or work. */
  notChecked: NotChecked[];
}

/**
 * What a server checked against home and work when it last asked Memory: the areas that the story reached
 * and, when Memory had more visits than Atlas reads, the days it asked about. Something added to the story
 * later in an area or on a day outside these has not been checked.
 */
export interface Checked {
  /** Squares of a tenth of a degree, `<lat>:<lon>` in tenths of a degree, rounded down. */
  areas: string[];
  days?: { startTime: string; endTime: string }[];
}

export interface SharedCopyOptions {
  radius?: number;
  /**
   * Leave out whatever has a place outside `checked.areas` or a date outside `checked.days` as well. Putting
   * it back does not keep it: nobody knows yet whether it is near home or work.
   */
  checked?: Checked;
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
  // Inspect every original edge, even when one end was removed. A single sparse edge can
  // cross both Home and Work, and putting either one back must not reveal the other.
  let last: T | undefined;
  for (const point of path) {
    let remove = false;
    let split = false;
    if (located(point)) {
      for (const place of places) {
        if (Math.abs(place.lat - point.lat) < FAR_DEG && metres(place, point) <= radius) {
          kinds.add(place.kind);
          remove = true;
        } else if (last && place.lat > Math.min(last.lat, point.lat) - FAR_DEG
          && place.lat < Math.max(last.lat, point.lat) + FAR_DEG && lineNear(last, point, place, radius)) {
          kinds.add(place.kind);
          split = true;
        }
      }
    }
    if (split || remove) close();
    if (!remove) piece.push(point);
    last = located(point) ? point : undefined;
  }
  close();
  return { kinds, pieces: kinds.size ? pieces : undefined };
}

const POSITIONED: Record<string, LeftOutKind> = {
  photo: 'photo', video: 'video', marker: 'pin', note: 'note', model: 'pin', splat: 'pin', tileset: 'pin',
};

/**
 * The ID of the way a journey recorded between two stops. It goes whole rather than cut: its pieces would no
 * longer fit the leg between the two stops, a moving dot would cross the gap and a journey made again from
 * the copy would keep one piece. The leg shows its estimate instead.
 *
 * This is `RECORDED_ROUTE_ID` from the scrapbook's recorded routes (CI-Spatial-Atlas#194), which is not on
 * this branch yet. Use that constant here once it is.
 */
const RECORDED_WAY = 'sb-route:';

/** The stop that a recorded way leads to: `sb-route:<entry>` ends at the stop `sb-<entry>`. */
const wayTo = (id: string) => `sb-${id.slice(RECORDED_WAY.length)}`;

/** Whether a leg's mode came with the recorded way (`source: 'recorded'`), not from the person. */
const recordedMode = (travel: Scene['travelFromPrevious']) => (travel as { source?: string } | undefined)?.source === 'recorded';

function cameraPoint(camera: Scene['camera']): LatLon | undefined {
  const point = camera?.location ?? (camera ? { lat: camera.lat, lon: camera.lon } : undefined);
  return located(point) ? point : undefined;
}

const refsOf = (scene: Scene): string[] => [...(scene.mediaIds ?? []), ...(scene.itemIds ?? []), ...(scene.items ?? [])];

const titled = (title: string | undefined) => (title?.trim() ? { title: title.trim() } : {});

/** The times in a scene's, photo's or pin's `time`, as milliseconds. */
function timesOf(time: unknown): number[] {
  const spec = time as { at?: string; start?: string; end?: string; stop?: string } | string | undefined;
  const texts = typeof spec === 'string' ? [spec] : [spec?.at, spec?.start, spec?.end, spec?.stop];
  return texts.flatMap((text) => {
    const ms = text ? instantMs(text) : NaN;
    return Number.isFinite(ms) ? [ms] : [];
  });
}

/** The times of a pin or route: its own and, for a recorded route, when it starts and ends. */
function itemTimes(item: Item): number[] {
  const ends = item.type === 'track' ? [item.path[0], item.path[item.path.length - 1]] : [];
  return [...timesOf(item.time), ...ends.flatMap((sample) => timesOf(sample?.time))];
}

/** What a stop shows, which stays the same when the stop gets another id. See `LeftOut.key`. */
function stopKey(scene: Scene, camera: LatLon | undefined): string {
  const refs = refsOf(scene);
  if (refs.length) return `stop:${[...new Set(refs)].sort().join('+')}`;
  const [time] = timesOf(scene.time);
  const where = camera ? `@${camera.lat.toFixed(4)},${camera.lon.toFixed(4)}` : `:${scene.id}`;
  return `stop${where}${time !== undefined ? `@${new Date(time).toISOString()}` : ''}`;
}

/** A square of a tenth of a degree, about 11 km by 9 km in Lisbon. See `Checked`. */
const AREA_PER_DEGREE = 10;
const areaOf = (point: LatLon) => `${Math.floor(point.lat * AREA_PER_DEGREE)}:${Math.floor(point.lon * AREA_PER_DEGREE)}`;
/**
 * A path gets a point at least every this many metres, so that a long straight stretch between two samples
 * is checked where it runs and not only at its ends.
 */
const ALONG_M = 5_000;

/** The points of a path, with more of them on long stretches. */
function alongPath(path: readonly Partial<LatLon>[]): LatLon[] {
  const points: LatLon[] = [];
  let last: LatLon | undefined;
  for (const point of path) {
    if (!located(point)) continue;
    const steps = last ? Math.floor(metres(last, point) / ALONG_M) : 0;
    for (let i = 1; i <= steps; i++) {
      const f = i / (steps + 1);
      points.push({ lat: last!.lat + (point.lat - last!.lat) * f, lon: last!.lon + (point.lon - last!.lon) * f });
    }
    points.push(point);
    last = point;
  }
  return points;
}

/**
 * Whether what is at these points and times was checked. Every place within 50 km of the story was kept when
 * it was checked (`placesAround`) and a point in a checked square is at most 16 km from a point the story had
 * then, so nothing near it was missed.
 */
function coverage({ areas, days }: Checked): (points: readonly LatLon[], times: readonly number[]) => boolean {
  const inside = new Set(areas);
  const windows = days?.map(({ startTime, endTime }) => [instantMs(startTime), instantMs(endTime)] as const);
  return (points, times) => points.every((point) => inside.has(areaOf(point)))
    && (!windows || times.every((ms) => windows.some(([from, to]) => ms >= from && ms <= to)));
}

/**
 * The story as it may leave Atlas: without what is near home or work, unless its key is in `putBack`.
 *
 * - A stop (scene) goes when its camera is near one, or when all it shows does. One that is put back keeps
 *   what it shows.
 * - A photo, video, pin or note goes when it is near one. So does a drawn area with a corner near one.
 * - A recorded route or drawn line is cut where it comes near one: at either end and where it passes by.
 *   The pieces that are left are separate routes, so no line is drawn across the gap. The recorded way
 *   between two stops of a journey goes whole.
 * - The next stop loses its travel choice when the one before it went, since that leg is not there now. It
 *   loses a recorded mode when the recorded way to it went, so an estimate is not labelled as recorded.
 * - The story's own camera and cover go when they show what went.
 * - With `checked`, whatever was not checked goes as well (`notChecked`) and cannot be put back.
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
  { radius = PRIVATE_RADIUS_M, checked }: SharedCopyOptions = {},
): SharedCopy<S> {
  const { sharing: _sharing, ...rest } = story as S & { sharing?: unknown };
  const base = ('sharing' in story ? rest : story) as S;
  const zones = places.filter(located);
  if (!zones.length && !checked) return { story: base, leftOut: [], putBack: [], notChecked: [] };

  const chosen = new Set(putBack);
  const near = (point: LatLon | undefined) => (point ? placeNear(point, zones, radius) : undefined);
  const covered = checked ? coverage(checked) : () => true;

  // Where each located thing is when that is near home or work. Also the things nobody checked.
  const thingPlace = new Map<string, PrivateKind>();
  const thingWhat = new Map<string, Omit<LeftOut, 'key' | 'id' | 'place'>>();
  const unchecked = new Set<string>();
  const sort = (id: string, what: Omit<LeftOut, 'key' | 'id' | 'place'>, points: LatLon[], times: number[]) => {
    if (!points.length) return;
    const at = points.map(near).find(Boolean);
    if (!covered(points, times)) unchecked.add(id);
    else if (at) thingPlace.set(id, at);
    else return;
    thingWhat.set(id, what);
  };
  // A Timeline visit and its picture can sit on opposite sides of the boundary. The
  // picture may also carry the visit's title and address. Check both locations.
  const visitLocations = new Map<string, LatLon[]>();
  for (const scene of story.scenes) {
    if (!scene.id.startsWith('sb-') && !scene.id.startsWith('scene_stop_')) continue;
    const point = cameraPoint(scene.camera);
    if (!point) continue;
    for (const id of scene.mediaIds ?? []) {
      const places = visitLocations.get(id);
      if (places) places.push(point);
      else visitLocations.set(id, [point]);
    }
  }
  for (const media of story.media ?? []) {
    const points = visitLocations.get(media.id) ?? [];
    if (located(media.location)) points.unshift(media.location);
    sort(media.id, { kind: media.kind === 'video' ? 'video' : 'photo', ...titled(media.caption ?? media.locationName) },
      points, timesOf(media.capturedAt));
  }
  for (const item of story.items ?? []) {
    if (item.type === 'track' || item.type === 'line') continue;
    const points = item.type === 'polygon' ? [...item.positions, ...(item.holes ?? []).flat()].filter(located)
      : located(item.position) ? [item.position] : [];
    sort(item.id, { kind: item.type === 'polygon' ? 'drawing' : POSITIONED[item.type] ?? 'pin', ...titled(item.title ?? item.placeName) },
      points, itemTimes(item));
  }

  // A restored stop keeps pictures checked for the same place. Restoring Home alone
  // does not permit a picture taken at Work.
  const leftOut: LeftOut[] = [];
  const keptOnPurpose: LeftOut[] = [];
  const notChecked: NotChecked[] = [];
  const goneScenes = new Set<string>();
  const shownByGone = new Set<string>();
  const keptWithStop = new Set<string>();
  for (const scene of story.scenes) {
    const refs = refsOf(scene);
    const camera = cameraPoint(scene.camera);
    const title = titled(scene.title ?? scene.place);
    const gone = (ref: string) => thingPlace.has(ref) || unchecked.has(ref);
    if ((camera && !covered([camera], timesOf(scene.time))) || (refs.length && refs.every((ref) => unchecked.has(ref)))) {
      notChecked.push({ id: scene.id, kind: 'stop', ...title });
      goneScenes.add(scene.id);
      refs.forEach((ref) => shownByGone.add(ref));
      continue;
    }
    const at = near(camera) ?? (refs.length && refs.every(gone) ? thingPlace.get(refs.find((ref) => thingPlace.has(ref))!) : undefined);
    if (!at) continue;
    const entry: LeftOut = { key: stopKey(scene, camera), id: scene.id, kind: 'stop', place: at, ...title };
    if (chosen.has(entry.key)) {
      keptOnPurpose.push(entry);
      refs.forEach((ref) => { if (thingPlace.get(ref) === at && !unchecked.has(ref)) keptWithStop.add(ref); });
    } else {
      leftOut.push(entry);
      goneScenes.add(scene.id);
      refs.forEach((ref) => shownByGone.add(ref));
    }
  }

  const goneThings = new Set<string>();
  for (const id of unchecked) {
    goneThings.add(id);
    // Counted with its stop, which says "2 stops" and not "2 stops and 2 photos".
    if (!shownByGone.has(id)) notChecked.push({ id, ...thingWhat.get(id)! });
  }
  for (const [id, place] of thingPlace) {
    if (keptWithStop.has(id)) continue;
    const entry: LeftOut = { key: id, id, place, ...thingWhat.get(id)! };
    if (chosen.has(id)) {
      keptOnPurpose.push(entry);
      continue;
    }
    goneThings.add(id);
    if (!shownByGone.has(id)) leftOut.push(entry);
  }

  // Routes, cut short of the places that are not put back for them.
  const items: Item[] = [];
  const pieceIds = new Map<string, string[]>();
  // The stops whose recorded way went.
  const wayGone = new Set<string>();
  for (const item of story.items ?? []) {
    if (goneThings.has(item.id)) continue;
    if (item.type !== 'track' && item.type !== 'line') {
      items.push(item);
      continue;
    }
    const path = item.type === 'track' ? item.path : item.positions;
    const way = item.type === 'track' && item.id.startsWith(RECORDED_WAY);
    const title = titled(item.title ?? item.placeName);
    if (!covered(alongPath(path), itemTimes(item))) {
      goneThings.add(item.id);
      if (way) wayGone.add(wayTo(item.id));
      notChecked.push({ id: item.id, kind: way ? 'way' : 'route', ...title });
      continue;
    }
    const came = cut(path, zones, radius).kinds;
    const outFor = [...came].filter((kind) => !chosen.has(`${item.id}@${kind}`));
    for (const kind of came) {
      const entry: LeftOut = { key: `${item.id}@${kind}`, id: item.id, kind: way ? 'way' : 'route', place: kind, ...title };
      if (!chosen.has(entry.key)) leftOut.push(entry);
      else keptOnPurpose.push(way && outFor.length ? { ...entry, stillOutFor: outFor } : entry);
    }
    const avoid = zones.filter(({ kind }) => outFor.includes(kind));
    if (way && avoid.length) {
      goneThings.add(item.id);
      wayGone.add(wayTo(item.id));
      continue;
    }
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
  const viewPoint = cameraPoint(story.view?.camera);
  const viewGone = !!viewPoint && (!!near(viewPoint) || !covered([viewPoint], []));
  if (!leftOut.length && !notChecked.length && !viewGone) return { story: base, leftOut, putBack: keptOnPurpose, notChecked };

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
      // The leg from a stop that went is not there now and a choice for it would land on another. A mode
      // that came with a recorded way that went would label the estimate as recorded.
      ...(travelFromPrevious && travelFromPrevious.fromId === previous?.id
        && !(recordedMode(travelFromPrevious) && wayGone.has(scene.id)) ? { travelFromPrevious } : {}),
    });
  }

  const media = story.media?.filter((item) => !goneThings.has(item.id));
  // A cover can be the picture of a photo or video pin as well as of a media item.
  const goneUris = new Set([
    ...(story.media ?? []).filter((item) => goneThings.has(item.id)).flatMap((item) => [item.uri, item.thumbnailUri ?? '']),
    ...(story.items ?? []).flatMap((item) => (goneThings.has(item.id) && (item.type === 'photo' || item.type === 'video')
      ? [item.media.url, item.media.thumbnailUrl ?? '', item.media.posterUrl ?? ''] : [])),
  ].filter(Boolean));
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
  return { story: copy as unknown as S, leftOut, putBack: keptOnPurpose, notChecked };
}

/** Everything the story places, for the places that matter to it. A long stretch of a path counts along its way. */
function pointsOf(story: Story): LatLon[] {
  const points: LatLon[] = [];
  const add = (point: Partial<LatLon> | undefined) => { if (located(point)) points.push(point); };
  for (const media of story.media ?? []) add(media.location);
  for (const item of story.items ?? []) {
    if (item.type === 'track') points.push(...alongPath(item.path));
    else if (item.type === 'line') points.push(...alongPath(item.positions));
    else if (item.type === 'polygon') item.positions.forEach(add);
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

/** How far from the story a home or workplace is kept with it (`placesAround`). */
export const AROUND_M = 50_000;

/**
 * The places within `metres` of something in the story. A server keeps these with a published story, so
 * that what is added to it later is left out as well and it keeps no home that the story is nowhere near.
 */
export function placesAround(places: readonly PrivatePlace[], story: Story, around = AROUND_M): PrivatePlace[] {
  const points = pointsOf(story);
  const degrees = around / 111_000 + 0.01;
  return places.filter((place) => points.some((point) => Math.abs(point.lat - place.lat) < degrees && metres(place, point) <= around));
}

/** What a server checks now, with the days Memory was asked about when it had too many visits to read. */
export function checkedFor(story: Story, days?: Checked['days']): Checked {
  return { areas: [...new Set(pointsOf(story).map(areaOf))].sort(), ...(days ? { days } : {}) };
}

/** Whether something in the story was not checked. Then the copy goes without it until it is. */
export function anythingNotChecked(story: Story, checked: Checked): boolean {
  return sharedCopy(story, [], [], { checked }).notChecked.length > 0;
}

/** Layers that put something on the map, as a GeoJSON or KML file, a 3D scan or a pin does. Atlas does not look into them. */
export const placedLayers = (story: Pick<Story, 'layers'>) =>
  (story.layers ?? []).filter((layer) => layer.kind !== 'imagery' && layer.kind !== 'terrain');

// ---- Asking Companion Memory ------------------------------------------------

/** Memory's known places. Those of kind home and work are private here. */
export const KNOWN_PLACES_QUERY = /* GraphQL */ `
  query AtlasKnownPlaces {
    knownPlaces { id kind coordinates { lat lng } }
  }
`;

/**
 * The homes and workplaces Memory worked out from where somebody spends nights and weekdays and nobody
 * confirmed yet. A `history` sign-in may not ask for them. Memory works them out on every request from all
 * located events, which can take a while on a large Memory, so they count when they come and do not stop
 * anything when they do not.
 */
export const KNOWN_PLACE_CANDIDATES_QUERY = /* GraphQL */ `
  query AtlasKnownPlaceCandidates {
    knownPlaceCandidates { kind lat lng }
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

const DID_NOT_SAY = 'Companion Memory did not say where home and work are.';
const isPrivateKind = (kind: unknown): kind is PrivateKind => kind === 'home' || kind === 'work';
const isDegrees = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** A home or workplace that Memory knows without saying where it is counts as Memory not saying. */
function knownPlacesFrom(data: unknown): PrivatePlace[] {
  const list = (data as { knownPlaces?: unknown } | null)?.knownPlaces;
  if (!Array.isArray(list)) throw new PrivatePlacesUnknown(DID_NOT_SAY);
  return list.flatMap((place: { kind?: unknown; coordinates?: { lat?: unknown; lng?: unknown } | null }) => {
    const kind = place?.kind;
    if (!isPrivateKind(kind)) return [];
    const { lat, lng } = place?.coordinates ?? {};
    if (!isDegrees(lat) || !isDegrees(lng)) throw new PrivatePlacesUnknown(DID_NOT_SAY);
    return [{ kind, lat, lon: lng }];
  });
}

function candidatesFrom(data: unknown): PrivatePlace[] {
  const list = (data as { knownPlaceCandidates?: unknown } | null)?.knownPlaceCandidates;
  if (!Array.isArray(list)) return [];
  return list.flatMap((place: { kind?: unknown; lat?: unknown; lng?: unknown } | null) =>
    (isPrivateKind(place?.kind) && isDegrees(place.lat) && isDegrees(place.lng) ? [{ kind: place.kind, lat: place.lat, lon: place.lng }] : []));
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
  const times = [
    ...story.scenes.flatMap((scene) => timesOf(scene.time)),
    ...(story.media ?? []).flatMap((media) => timesOf(media.capturedAt)),
    ...(story.items ?? []).flatMap(itemTimes),
  ].sort((a, b) => a - b);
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

export interface PrivatePlacesAnswer {
  places: PrivatePlace[];
  /** The days Memory was asked about, when it had more visits than Atlas reads. Only they were checked. */
  days?: { startTime: string; endTime: string }[];
}

export interface PrivatePlacesOptions {
  /** Ask for the homes and workplaces Memory guessed as well. A `history` sign-in may not. */
  candidates?: boolean;
}

/**
 * Where home and work are, from Companion Memory: its known places, the Home and Work visits that Google
 * Timeline left there and, with `candidates`, the ones Memory guessed. Throws `PrivatePlacesUnknown`, or
 * whatever `send` throws, when Memory could not say. Nothing may leave then.
 *
 * The visits come newest first. When there are more than twenty pages of them, the days of the story are
 * asked for as well, which is where a stop at home would be: an old home is not among the newest visits.
 */
export async function privatePlacesChecked(send: MemorySend, story: Story, { candidates = false }: PrivatePlacesOptions = {}): Promise<PrivatePlacesAnswer> {
  const found = knownPlacesFrom(await send(KNOWN_PLACES_QUERY, {}));
  if (candidates) found.push(...candidatesFrom(await send(KNOWN_PLACE_CANDIDATES_QUERY, {}).catch(() => null)));

  /** Whether all of them were read. */
  const visits = async (range: { startTime?: string; endTime?: string }): Promise<boolean> => {
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer = (await send(PRIVATE_VISITS_QUERY, { first: 100, after, ...range })) as VisitPage | null;
      if (!answer?.search) throw new PrivatePlacesUnknown(DID_NOT_SAY);
      found.push(...visitsFrom(answer));
      const { hasNextPage, endCursor } = answer.search.pageInfo ?? {};
      if (!hasNextPage || !endCursor || !answer.search.edges?.length) return true;
      after = endCursor;
    }
    return false;
  };

  if (await visits({})) return { places: distinct(found) };
  const windows = windowsOf(story);
  for (const range of windows) {
    if (!(await visits(range))) {
      throw new PrivatePlacesUnknown('Companion Memory has more Home and Work visits than Atlas can look through. Make the journey shorter.');
    }
  }
  if (!windows.length) {
    throw new PrivatePlacesUnknown('Companion Memory has more Home and Work visits than Atlas can look through. This story has no dates to narrow them.');
  }
  return { places: distinct(found), days: windows };
}

/** `privatePlacesChecked` without the days. */
export async function privatePlacesFromMemory(send: MemorySend, story: Story, options?: PrivatePlacesOptions): Promise<PrivatePlace[]> {
  return (await privatePlacesChecked(send, story, options)).places;
}

// ---- Saying what was left out -----------------------------------------------

const PLACE_NAMES: Record<PrivateKind, string> = { home: 'Home', work: 'Work' };
const NOUNS: Record<Exclude<LeftOutKind, 'route'>, [string, string]> = {
  stop: ['stop', 'stops'], photo: ['photo', 'photos'], video: ['video', 'videos'], pin: ['pin', 'pins'],
  note: ['note', 'notes'], drawing: ['drawing', 'drawings'], way: ['recorded route', 'recorded routes'],
};

/** "2 stops and 1 photo", in the order of `NOUNS`, with routes last when `routes` counts them too. */
function counted(entries: readonly { kind: LeftOutKind }[], routes = false): string[] {
  const nouns: [string, [string, string]][] = [...Object.entries(NOUNS), ...(routes ? [['route', ['route', 'routes']] as [string, [string, string]]] : [])];
  return nouns.flatMap(([kind, [one, many]]) => {
    const n = entries.filter((entry) => entry.kind === kind).length;
    return n ? [`${n} ${n === 1 ? one : many}`] : [];
  });
}

const listed = (parts: string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? '');

/**
 * One line for each place, such as "2 stops at Home are left out." or, with `kept`, "2 stops at Home are
 * put back." A route says where it ends now. A recorded way that another place still keeps out says so.
 */
export function leftOutLines(entries: readonly LeftOut[], kept = false): { place: PrivateKind; text: string }[] {
  const lines: { place: PrivateKind; text: string }[] = [];
  for (const place of ['home', 'work'] as const) {
    const here = entries.filter((entry) => entry.place === place);
    if (!here.length) continue;
    const name = PLACE_NAMES[place];
    const held = kept ? here.filter((entry) => entry.stillOutFor?.length) : [];
    const counts = counted(here.filter((entry) => !held.includes(entry)));
    const routes = here.filter((entry) => entry.kind === 'route').length;
    const things = counts.length
      ? `${listed(counts)} at ${name} ${counts.length === 1 && counts[0]!.startsWith('1 ') ? 'is' : 'are'} ${kept ? 'put back' : 'left out'}.`
      : '';
    const route = !routes ? ''
      : kept ? `${routes === 1 ? 'A route runs' : `${routes} routes run`} all the way to ${name}.`
        : `${routes === 1 ? 'A route stops' : `${routes} routes stop`} short of ${name}.`;
    const others = listed((['home', 'work'] as const).filter((kind) => held.some((entry) => entry.stillOutFor!.includes(kind)))
      .map((kind) => PLACE_NAMES[kind]));
    const still = !held.length ? ''
      : `${held.length === 1 ? 'The recorded route' : `${held.length} recorded routes`} at ${name} also ${held.length === 1 ? 'passes' : 'pass'} ${others}. `
        + `${held.length === 1 ? 'It stays' : 'They stay'} out until ${others} ${others.includes(' and ') ? 'are' : 'is'} put back too.`;
    lines.push({ place, text: [things, route, still].filter(Boolean).join(' ') });
  }
  return lines;
}

/** The keys to put back for one place: everything near it that was left out. */
export const keysAt = (entries: readonly LeftOut[], place: PrivateKind): string[] =>
  entries.filter((entry) => entry.place === place).map((entry) => entry.key);

/**
 * What a copy leaves out because it was never checked against home and work, such as "2 photos are not
 * shared yet. Atlas has not checked them against home and work." Empty when there is nothing.
 */
export function notCheckedLine(entries: readonly NotChecked[]): string {
  const counts = counted(entries, true);
  if (!counts.length) return '';
  const one = counts.length === 1 && counts[0]!.startsWith('1 ');
  return `${listed(counts)} ${one ? 'is' : 'are'} not shared yet. Atlas has not checked ${one ? 'it' : 'them'} against home and work.`;
}

/** Said whenever a copy has layers that put something on the map (`placedLayers`). Empty without. */
export function layersLine(story: Pick<Story, 'layers'>): string {
  const n = placedLayers(story).length;
  if (!n) return '';
  return `${n === 1 ? 'The layer you added is' : `The ${n} layers you added are`} shared as ${n === 1 ? 'it is' : 'they are'}. Atlas does not check layers for home and work.`;
}
