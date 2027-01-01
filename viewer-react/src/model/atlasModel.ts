import { civilTime, photoZone, wallClock } from './civilTime.js';
import { mediaTitle } from './browse.js';
import { solarShift } from './clockPicker.js';
import { byTime } from './storyClock.js';
/**
 * Derive the redesign shell's view-model from a loaded Story. The Story is the
 * same 4D unit CI-Server Memory produces (docs/REDESIGN.md); here we shape it
 * into the stats / scrapbook / inspector / time-machine / globe the UI renders.
 */
import {
  dayOnly, dayOnlyName, itemInstant, resolveInstant, sceneInstant, storyEntities, timelineBounds, sceneNarrative, sceneHighlightIds,
  type GeoPoint, type Item, type Story, type TimeSpec, type TravelFromPrevious,
} from '@companion-atlas/story';
import { looksAt, placeInView } from '../authoring/camera.js';
import { isDrawingId } from '../authoring/store.js';
import { OWN_MAP } from '../story/localStory.js';
import { isInlinePhoto } from '../ui/safeUrl.js';

export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';

export interface AtlasMedia {
  url?: string;
  thumbnailUrl?: string;
  kind?: 'image' | 'video' | 'image-set';
  /** Original capture point when the picture illustrates a different stop. */
  location?: GeoPoint;
}

export interface AtlasMemory {
  timeZone?: string;
  zoneLabel?: string;
  id: string;
  title: string;
  narrative?: string;
  timeMs: number;
  /** A synthetic position on the timeline cannot establish speed. */
  timeEstimated?: boolean;
  /** The story gives no date. `timeMs` is only the end of the clock, and is never shown or written down. */
  undated?: boolean;
  /** Undated beside something that has a date, so that the clock passes it by. */
  offClock?: boolean;
  /** The date at its place, as far as it is known: "2019-06-17", or "2019-06" or "2019" where its source says no more. */
  day?: string;
  /** Explicit user choice, only valid for the original pair of stops. */
  travelFromPrevious?: TravelFromPrevious;
  whenDate: string; // "Jun 17, 2019", "Date unknown", or nothing where the whole map has no date
  whenTime: string; // "7:41 PM" — historical local time at the memory's place, "Time estimated", or nothing for a day alone
  tod: TimeOfDay;
  lat?: number;
  lon?: number;
  place?: string;
  gradient: string; // placeholder "photo" tint when there's no real media
  media?: AtlasMedia; // real media co-located with this memory (CI-Server)
  tags?: string[]; // real entity tags when present
  people?: string[]; // participant entity ids from Companion Memory
  /** Named place this happened at, and the join key for its visit history. */
  placeId?: string;
  /** calendar | travel | commerce — where this memory came from. */
  category?: string;
  /** The entity's provenance and type, so an imported waypoint is not called a Memory. */
  sourceKind?: string;
  itemType?: string;
  /** Runtime-only reference for a selected photo in a local history journey. */
  weatherPhotoId?: string;
  /** Weather attached to the original Story/media, preferred over reanalysis. */
  weather?: unknown;
  /** Minutes, when the source knew how long it lasted. */
  durationMinutes?: number;
}

/** Not even its day is known. */
const unsure = (memory: AtlasMemory): boolean => !!memory.timeEstimated && !memory.day;

/** A place the person returned to, aggregated from the loaded memories. */
export interface AtlasPlaceSummary {
  id: string;
  name: string;
  visits: number;
  /** Infinite when no visit has a date. */
  firstMs: number;
  lastMs: number;
  memories: AtlasMemory[];
}

export interface AtlasModel {
  title: string;
  stats: { memories: number; places: number; years: number };
  memories: AtlasMemory[];
  focused: AtlasMemory | null;
  /** The items that a scene stands for, with its id: they have its pin, and no line of their own in the lists. */
  covered: ReadonlyMap<string, string>;
  /** `timeZone` is set when everything on the map shares one: a walk or a weekend has one local time.
   *  `undated` is set when nothing has a date: then the clock shows the moment the map was made.
   *  `recorded` is set when a track has hours, whether or not the places have any. */
  timeline: {
    startMs: number; stopMs: number; ticks: { label: string; ms: number }[]; timeZone?: string; undated?: boolean; recorded?: boolean;
  };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const GRADIENTS = [
  'linear-gradient(135deg,#0d5f67,#1c8791 60%,#72ddd4)',
  'linear-gradient(150deg,#0a222e,#ff8d6e 130%)',
  'linear-gradient(135deg,#0a222e,#2c676d,#abd4d8)',
  'linear-gradient(135deg,#123,#ffb27a)',
  'linear-gradient(135deg,#0d5f67,#b79cff)',
];

export function timeOfDay(hour: number): TimeOfDay {
  if (hour < 6 || hour >= 20) return 'night';
  if (hour < 8) return 'dawn';
  if (hour < 17) return 'day';
  return 'dusk';
}

/**
 * Format an instant as the *local solar* wall-clock at a given longitude
 * (≈ 1 hour per 15°), so the time-of-day cue matches the globe's day/night
 * terminator instead of the viewer's browser timezone. Reads the UTC fields of
 * a longitude-shifted instant, which keeps it independent of where the app runs.
 */
export function solarLocal(ms: number, lon?: number): { whenDate: string; whenTime: string; tod: TimeOfDay } {
  const wall = ms + ((lon ?? 0) / 15) * 3_600_000;
  const { whenDate, whenTime } = wallClock(wall);
  return { whenDate, whenTime, tod: timeOfDay(new Date(wall).getUTCHours()) };
}

/** The time of day with its time zone, as far as anybody knows it. */
export function whenClock(m: Pick<AtlasMemory, 'whenTime' | 'timeEstimated' | 'zoneLabel' | 'lon'>): string {
  return !m.whenTime || m.timeEstimated ? m.whenTime : `${m.whenTime} ${m.zoneLabel ?? (m.lon == null ? 'UTC' : 'solar')}`;
}

/** The date, and then the time of day if there is one. */
export const whenLine = (m: Parameters<typeof whenClock>[0] & Pick<AtlasMemory, 'whenDate'>): string =>
  [m.whenDate, whenClock(m)].filter(Boolean).join(' · ');

/** A source interval can supply dwell time even without a separate duration. */
function stopDuration(minutes: number | undefined, time: TimeSpec | undefined, start: number, lon?: number): number | undefined {
  if (minutes != null) return Number.isFinite(minutes) && minutes >= 0 ? minutes : undefined;
  const end = typeof time === 'object' ? time.stop ?? time.end : undefined;
  const elapsed = resolveInstant(end, lon) - start;
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed / 60_000 : undefined;
}

const locKey = (lat: number, lon: number) => `${lat.toFixed(3)},${lon.toFixed(3)}`;

/** One place, as far as a pin is concerned. */
const SAME_PLACE_METRES = 100;

/** Saved from a file, a story or an upload. Only what Atlas saved has a `sourceId` here. */
const isSavedPlace = ({ source }: Item): boolean => source?.kind === 'ci-memory' && !!source.sourceId
  && !isDrawingId(source.sourceId.split(/[:/]/).pop()!);

/**
 * What belongs in the list although nobody knows when it was: a photo, and a place with a name or a text. The bare
 * points of a survey do not. What somebody drew has a list of its own, also when it comes back from a Memory.
 */
const listedWithoutDate = (item: Item): boolean => item.type === 'photo' || item.type === 'video' || (
  item.type === 'marker' && !!(item.title?.trim() || item.description?.trim())
  && (['import', 'upload', undefined].includes(item.source?.kind) || isSavedPlace(item)));
const isMedia = (u?: string) => !!u && (/^https?:\/\//i.test(u) || /^\/stories\/[a-z0-9_-]+\.jpg$/i.test(u));

const isPhoto = (url?: string) => isMedia(url) || isInlinePhoto(url);

/** Best *thumbnail* URL for a memory (small surfaces: scrapbook/gallery/related),
 *  or undefined to fall back to the tint. */
export function mediaThumb(m: AtlasMemory): string | undefined {
  if (isPhoto(m.media?.thumbnailUrl)) return m.media!.thumbnailUrl;
  if (isPhoto(m.media?.url) && m.media?.kind !== 'video') return m.media!.url;
  return undefined;
}

/** A playable video must use the media source, never its still thumbnail. */
export function mediaVideo(m: AtlasMemory): string | undefined {
  return m.media?.kind === 'video' && isMedia(m.media.url) ? m.media.url : undefined;
}

/** Best *full-resolution* image URL for a memory (the lightbox), preferring the
 *  source over the thumbnail. Undefined → fall back to the tint. */
export function mediaFull(m: AtlasMemory): string | undefined {
  if (isPhoto(m.media?.url) && m.media?.kind !== 'video') return m.media!.url;
  if (isPhoto(m.media?.thumbnailUrl)) return m.media!.thumbnailUrl;
  return undefined;
}

/** Keep the capture point when a visit borrows its picture, including on a later export. */
export function visitPicture(photo: AtlasMemory | undefined): AtlasMedia | undefined {
  if (!photo?.media || photo.media.location || photo.lat == null || photo.lon == null) return photo?.media;
  return { ...photo.media, location: { lat: photo.lat, lon: photo.lon } };
}

/** A copy of a journey with the photos stored inside an opened file, for a download, the headset and
 * Memory. The original stays as it is: Memory gets that one when the copy is too large.
 * The map is keyed by the generated scene id, so only selected stops travel. */
export function withLocalScrapbookPhotos(
  story: Story, photos: ReadonlyMap<string, AtlasMemory['media']>,
): Story {
  if (!photos.size || story.provenance?.source !== 'companion-atlas') return story;
  const media = [...(story.media ?? [])];
  const used = new Set([...media, ...(story.items ?? [])].map(m => m.id));
  const scenes = story.scenes.map(scene => {
    const location = scene.camera?.location;
    if (!location || !scene.id.startsWith('sb-') || sceneHighlightIds(scene).length) return scene;
    const photo = photos.get(scene.id);
    if (!photo || photo.kind === 'video') return scene;
    const uri = [photo.url, photo.thumbnailUrl].find(isInlinePhoto);
    const id = 'sb-media-' + scene.id.slice(3);
    if (!uri || used.has(id)) return scene;
    used.add(id);
    media.push({
      id, kind: 'image', uri, location: photo.location ?? location, caption: scene.title, locationName: scene.place,
      capturedAt: typeof scene.time === 'string' && (!scene.timeEstimated || dayOnly(scene.time)) ? scene.time : undefined,
    });
    return { ...scene, mediaIds: [id] };
  });
  return media.length === (story.media?.length ?? 0) ? story : { ...story, scenes, media };
}

export function deriveModel(story: Story): AtlasModel {
  const entities = storyEntities(story);
  const bounds = timelineBounds(story);
  const startMs = Date.parse(bounds.start);
  const stopMs = Date.parse(bounds.stop);

  // A place can host many visits. Match media and historical conditions by
  // identity first. Only infer a scene's source from unambiguous coordinates.
  type Visit = { media?: AtlasMedia; tags?: string[]; place?: string; people?: string[]; weather?: unknown };
  const byId = new Map<string, Visit>();
  const byLoc = new Map<string, Visit | null>();
  const placed = new Map<string, { id: string; at: GeoPoint; ms: number }>();
  const source = new Map(story.media?.map(m => [m.id, m]));
  for (const e of entities) {
    const mi = source.get(e.id);
    const visit: Visit = {
      place: mi?.locationName, people: mi?.people, tags: e.tags,
      weather: e.source?.weather ?? mi?.exif?.weather,
    };
    if ((e.type === 'photo' || e.type === 'video') && e.media) {
      visit.media = {
        url: e.media.url,
        thumbnailUrl: e.media.thumbnailUrl ?? e.media.posterUrl,
        kind: e.type === 'video' ? 'video' : 'image',
      };
    }
    byId.set(e.id, visit);
    const pos = 'position' in e ? e.position : undefined;
    if (pos) {
      const key = locKey(pos.lat, pos.lon);
      byLoc.set(key, byLoc.has(key) ? null : visit);
      placed.set(e.id, { id: e.id, at: pos, ms: itemInstant(e) });
    }
  }

  const covered = new Map<string, string>();

  // Scenes are the narrative "memories" (sorted chronologically = journey order).
  const scenes = story.scenes.map((sc) => {
    const ms = sceneInstant(sc);
    const ids = sceneHighlightIds(sc);
    const held = ids.flatMap((id) => placed.get(id) ?? []);
    const { camera } = sc;
    const view = placeInView(camera);
    // The pin of a saved view stands on the first thing that it shows, and not beside it.
    const pin = camera && !camera.location && held.find(({ at }) => looksAt(camera, at))?.at || view;
    // A scene without a date does not stand for something that has one.
    const [only] = held;
    if (only && ids.length === 1 && !covered.has(only.id) && pin && (Number.isFinite(ms) || !Number.isFinite(only.ms))
      && haversineMetres(pin.lat, pin.lon, only.at.lat, only.at.lon) < SAME_PLACE_METRES) covered.set(only.id, sc.id);
    return { sc, ms, view, pin };
  }).sort((a, b) => a.ms - b.ms);
  let memories: AtlasMemory[] = scenes.map(({ sc, ms, view, pin: loc }, i) => {
    const undated = !Number.isFinite(ms) || undefined;
    const day = dayOnly(sc.time)?.text;
    const t = undated ? stopMs : ms;
    // Early scrapbook exports gave media a predictable id but left the link
    // off the scene. Never borrow another visit's photo by location.
    const scrapbook = story.provenance?.source === 'companion-atlas' && sc.id.startsWith('sb-');
    const ids = scrapbook && !sc.itemIds && !sc.items && !sc.mediaIds
      ? ['sb-media-' + sc.id.slice(3)]
      : sceneHighlightIds(sc);
    // Older projected scenes retain media ids and timestamps but omit the
    // source clock flag. A nearby photo alone cannot establish a time match.
    const media = ids.length === 1 ? source.get(ids[0]!) : undefined;
    const timedSource = media?.capturedAt && resolveInstant(media.capturedAt, loc?.lon) === ms ? media : undefined;
    const refs = ids.map(id => byId.get(id));
    const extra = ids.length
      ? refs.find(v => v?.media) ?? refs.find(Boolean)
      : !scrapbook && loc ? byLoc.get(locKey(loc.lat, loc.lon)) : undefined;
    return {
      id: sc.id,
      title: sc.title ?? `Memory ${i + 1}`,
      narrative: sceneNarrative(sc),
      timeMs: t,
      timeEstimated: day || undated ? true : sc.timeEstimated ?? timedSource?.timeEstimated,
      undated,
      day,
      travelFromPrevious: sc.travelFromPrevious,
      ...solarLocal(t, loc?.lon),
      lat: loc?.lat,
      lon: loc?.lon,
      // Of the view, because a time without a time zone is read there (see `exactTimes`).
      timeZone: undated ? undefined : photoZone(view?.lat, view?.lon),
      place: sc.place ?? extra?.place,
      gradient: GRADIENTS[i % GRADIENTS.length]!,
      media: extra?.media && media?.location && (media.location.lat !== loc?.lat || media.location.lon !== loc?.lon)
        ? { ...extra.media, location: media.location } : extra?.media,
      tags: extra?.tags,
      people: extra?.people,
      weather: extra?.weather,
      placeId: (sc as { placeId?: string }).placeId,
      category: (sc as { category?: string }).category,
      durationMinutes: stopDuration(sc.durationMinutes, sc.time, ms, loc?.lon) ?? timedSource?.durationMinutes,
    };
  });

  // Fallback: a CI-Server memory query yields located media/markers with no
  // authored scenes — project those entities into memories so every memory
  // surface (scrapbook / inspector / time-machine / globe) still populates.
  // On someone's own map, a view they saved is one more memory and does not
  // stand for all the others: the places that no scene shows are listed too.
  // So does an exported file whose scenes are all such views.
  if (story.id === OWN_MAP || scenes.every(({ sc }) => sc.id.startsWith('atlas-scene-'))) {
    const located: { id: string; title?: string; description?: string; place?: string; lat: number; lon: number; ms: number; day?: string; timeEstimated?: boolean; media?: AtlasMedia; tags?: string[]; placeId?: string; category?: string; durationMinutes?: number; sourceKind?: string; itemType?: string; weather?: unknown }[] = [];
    const listed = new Set(memories.map(({ id }) => id));
    for (const e of entities) {
      const pos = 'position' in e ? e.position : undefined;
      const ms = itemInstant(e);
      const dated = Number.isFinite(ms);
      const media = source.get(e.id);
      if (pos && (dated || listedWithoutDate(e)) && !covered.has(e.id) && !listed.has(e.id)) {
        const day = dayOnly(e.time)?.text;
        const extra = byId.get(e.id);
        const ex = e as { placeId?: string; placeName?: string; category?: string; durationMinutes?: number };
        located.push({
          // The marker of a sound carries the address of its file where others have their text.
          id: e.id, title: e.title, description: media?.kind === 'audio' ? media.description : e.description,
          // The resolved Place name beats the per-event label, which is often
          // the event's own title echoed back.
          place: ex.placeName ?? extra?.place,
          lat: pos.lat, lon: pos.lon, ms, day, media: extra?.media, tags: extra?.tags ?? e.tags,
          placeId: ex.placeId, category: ex.category, timeEstimated: day || !dated ? true : media?.timeEstimated,
          durationMinutes: stopDuration(ex.durationMinutes ?? media?.durationMinutes, e.time, ms, pos.lon),
          sourceKind: e.source?.kind, itemType: e.type,
          weather: e.source?.weather ?? extra?.weather,
        });
      }
    }
    located.sort((a, b) => a.ms - b.ms);
    const found = located.map((x, i): AtlasMemory => ({
      id: x.id,
      title: x.title ?? `Memory ${scenes.length + i + 1}`,
      narrative: x.description,
      timeMs: x.ms === Infinity ? stopMs : x.ms,
      timeEstimated: x.timeEstimated,
      undated: x.ms === Infinity || undefined,
      day: x.day,
      ...solarLocal(x.ms === Infinity ? stopMs : x.ms, x.lon),
      lat: x.lat,
      lon: x.lon,
      // Left undefined when the source gave no place, rather than falling back
      // to the memory's own title. 147 of 791 located memories in a real archive
      // have no resolved place — every Amazon delivery (75/75) and 72 calendar
      // entries — so the fallback was rendering "Amazon order — 9 items" as
      // though it were a venue, in the place chip, the inspector's location row
      // and the time-machine readout. A coordinate with no name is honest; a
      // title standing in for a name is not.
      place: x.place,
      gradient: GRADIENTS[i % GRADIENTS.length]!,
      media: x.media,
      tags: x.tags,
      people: byId.get(x.id)?.people,
      placeId: x.placeId,
      category: x.category,
      sourceKind: x.sourceKind,
      itemType: x.itemType,
      weather: x.weather,
      durationMinutes: x.durationMinutes,
    }));
    memories = [...memories, ...found].sort(byTime);
  }

  for (const m of memories) {
    if (m.media) m.title = mediaTitle(m.title, m.place, m.media.kind === 'video');
  }

  // Count distinct places by the server's place identity where it resolved one,
  // falling back to a rounded coordinate. Coordinate-keying alone counted one
  // venue twice whenever two sources geocoded it a few metres apart.
  const places = new Set<string>();
  for (const m of memories) {
    if (m.placeId) places.add(`id:${m.placeId}`);
    else if (m.lat != null && m.lon != null) places.add(locKey(m.lat, m.lon));
  }
  // Memory ids come straight from the source (scene ids, or CI-Server entity
  // ids), and a single CI-Server event can surface more than once — e.g. the
  // same located event projected as both a photo and a marker. Duplicates reach
  // React as repeated `key`s, which makes it omit or double-render frames, so
  // the scrapbook silently loses cards and clicks land on the wrong memory.
  // Dedupe once here rather than at each render site.
  const seenIds = new Set<string>();
  memories = memories.filter((m) => (seenIds.has(m.id) ? false : (seenIds.add(m.id), true)));
  // Keep the solar day/night cue, but show the historical clock at the
  // location. Solar time is only a fallback without a known zone.
  const dated = memories.some((m) => !m.undated) || Number.isFinite(resolveInstant(story.timeline?.start))
    || entities.some((e) => e.type === 'track' || Number.isFinite(itemInstant(e)));
  for (const memory of memories) {
    if (memory.undated) {
      Object.assign(memory, { offClock: dated || undefined, whenDate: dated ? 'Date unknown' : '', whenTime: '' });
      continue;
    }
    if (!Number.isFinite(memory.timeMs)) continue;
    const timeZone = memory.timeZone ?? photoZone(memory.lat, memory.lon);
    const local = timeZone ? civilTime(memory.timeMs, timeZone) : undefined;
    if (local) Object.assign(memory, { timeZone, zoneLabel: local.zoneLabel, whenDate: local.whenDate, whenTime: local.whenTime });
    const day = dayOnly(memory.day);
    if (day) Object.assign(memory, { whenDate: dayOnlyName(day), whenTime: '' });
    else if (memory.timeEstimated) memory.whenTime = 'Time estimated';
    else memory.day = (local ?? wallClock(memory.timeMs + solarShift(memory.lon))).stamp.split('T')[0];
  }
  const zones = new Set(memories.filter((m) => !m.undated && m.lat != null && m.lon != null).map((m) => m.timeZone));
  for (const item of entities) {
    if (item.type !== 'track') continue;
    for (const end of [item.path[0]!, item.path[item.path.length - 1]!]) zones.add(photoZone(end.lat, end.lon));
  }
  // Check adjacency after sorting and deduplication, without mutating the story.
  memories.forEach((m, i) => {
    if (m.travelFromPrevious && m.travelFromPrevious.fromId !== memories[i - 1]?.id) delete m.travelFromPrevious;
  });

  const years = Number.isFinite(startMs) && Number.isFinite(stopMs)
    ? Math.max(1, new Date(stopMs).getUTCFullYear() - new Date(startMs).getUTCFullYear() + 1)
    : 1;

  // Timeline axis ticks (evenly spaced across the span). The label granularity
  // follows the span: a single afternoon's worth of memories labelled `MMM D`
  // renders the same date six times and tells the reader nothing, so short spans
  // fall back to clock time and multi-year spans collapse to month + year.
  const ticks: { label: string; ms: number }[] = [];
  if (Number.isFinite(startMs) && Number.isFinite(stopMs) && stopMs > startMs) {
    const span = stopMs - startMs;
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;
    // Exports use a fixed UTC scale. The interactive ruler recalculates
    // its labels in the current visit's historical zone.
    const label = (d: Date): string => {
      if (span < 36 * HOUR) {
        const h = d.getUTCHours();
        const h12 = h % 12 === 0 ? 12 : h % 12;
        return `${h12}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'} UTC`;
      }
      if (span < 400 * DAY) return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
      return dayOnlyName({ ms: d.getTime(), unit: 'month' });
    };
    const n = 5;
    for (let i = 0; i <= n; i++) {
      const ms = startMs + (span * i) / n;
      ticks.push({ label: label(new Date(ms)), ms });
    }
  }

  return {
    title: story.title,
    // "Memories" counts the narrative memories the UI actually shows (cards /
    // pins), not the raw entity count (which also includes derived tilesets).
    stats: { memories: memories.length, places: places.size, years },
    memories,
    focused: memories[memories.length - 1] ?? memories[0] ?? null,
    covered,
    timeline: {
      startMs, stopMs, ticks, timeZone: zones.size === 1 ? [...zones][0] : undefined, undated: !dated || undefined,
      recorded: entities.some((e) => e.type === 'track') || undefined,
    },
  };
}

/** The moment whose story segment is active at `ms`. On a route, the next
 * place must not become current halfway through the flight just because it is
 * now closer in time. Also works for unsorted archive queries. */
export function activeMemoryAt(memories: readonly AtlasMemory[], ms: number, reverse = false): AtlasMemory | null {
  let first: AtlasMemory | null = null;
  let passed: AtlasMemory | null = null;
  const direction = reverse ? -1 : 1;
  for (const memory of memories) {
    if (memory.offClock) continue;
    if (!first || (memory.timeMs - first.timeMs) * direction < 0) first = memory;
    // The outbound leg of a tied group leaves its last stop going forward
    // and its first stop going backward, matching the stable travel sort.
    if ((memory.timeMs - ms) * direction <= 0 &&
      (!passed || (reverse ? memory.timeMs < passed.timeMs : memory.timeMs >= passed.timeMs))) passed = memory;
  }
  return passed ?? first;
}

/**
 * Fill in the place of memories the server could not resolve one for, using the
 * nearest known Place.
 *
 * A real archive leaves a lot of these: every Amazon delivery (75 of 75) and 72
 * calendar entries arrive with coordinates but no place, because the source
 * never carried an address the geocoder could pin. They are not junk — the 75
 * deliveries sit at 44 distinct points, one of them a hotel near SFO that the
 * owner was evidently staying in — so dropping them loses real history, and
 * naming them after their own title ("Amazon order — 9 items") invents a venue
 * that does not exist.
 *
 * The Places already loaded for the places layer are enough to name most of
 * them, so this costs no extra request. The radius is deliberately tight: a
 * delivery is at an address, and borrowing a name from 500 m away would assert
 * something false rather than leave a coordinate honestly unnamed.
 */
export function nameUnplacedMemories(
  memories: AtlasMemory[],
  places: { id: string; name?: string; latitude?: number; longitude?: number }[],
  radiusMetres = 150,
): AtlasMemory[] {
  const located = places.filter(
    (p) => p.name && typeof p.latitude === 'number' && typeof p.longitude === 'number',
  );
  if (located.length === 0) return memories;

  return memories.map((m) => {
    if (m.place || m.lat == null || m.lon == null) return m;

    let best: { id: string; name?: string } | undefined;
    let bestMetres = radiusMetres;
    for (const p of located) {
      const metres = haversineMetres(m.lat, m.lon, p.latitude!, p.longitude!);
      if (metres < bestMetres) {
        bestMetres = metres;
        best = p;
      }
    }
    return best ? { ...m, place: best.name, placeId: m.placeId ?? best.id } : m;
  });
}

/** Great-circle distance in metres. Exact enough at the scale that matters here. */
export function haversineMetres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Group the loaded memories by place, most-visited first.
 *
 * This is the shape a real archive actually has: a person's located history is
 * dominated by a handful of places they returned to — one venue 50 times, an
 * airport 19 — and "what was this place to me" is the question the flat list of
 * pins cannot answer.
 */
export function placeSummaries(memories: AtlasMemory[]): AtlasPlaceSummary[] {
  const byPlace = new Map<string, AtlasMemory[]>();
  for (const m of memories) {
    const key = m.placeId ?? (m.place ? `name:${m.place}` : null);
    if (!key) continue;
    const visits = byPlace.get(key);
    if (visits) visits.push(m);
    else byPlace.set(key, [m]);
  }
  return [...byPlace].map(([id, visits]): AtlasPlaceSummary => {
    const sure = visits.filter((m) => !unsure(m));
    const times = (sure.length ? sure : visits.filter((m) => !m.undated)).map((m) => m.timeMs);
    return {
      id,
      name: visits[0]!.place ?? visits[0]!.title, // only reached when m.place exists (see key guard)
      visits: visits.length,
      firstMs: times.reduce((a, b) => Math.min(a, b), Infinity),
      lastMs: times.reduce((a, b) => Math.max(a, b), -Infinity),
      memories: visits,
    };
  }).sort((a, b) => b.visits - a.visits);
}

/** The memory nearest in time, including one still in the future. Useful for
 * the browse-around-time strip; active journey state uses `activeMemoryAt`. */
export function nearestMemory(memories: AtlasMemory[], ms: number): AtlasMemory | null {
  let best: AtlasMemory | null = null;
  let bd = Infinity;
  for (const m of memories) {
    const dd = Math.abs(m.timeMs - ms);
    if (dd < bd && !m.offClock) { bd = dd; best = m; }
  }
  return best;
}

/** The `count` memories nearest in time to `ms`, returned in chronological order
 *  (drives the time-window scrapbook so scrubbing repopulates the frames). Those
 *  without a date only fill the room that is left. */
export function memoriesAround(memories: AtlasMemory[], ms: number, count: number): AtlasMemory[] {
  return [...memories]
    .sort((a, b) => Number(!!a.undated) - Number(!!b.undated) || Math.abs(a.timeMs - ms) - Math.abs(b.timeMs - ms))
    .slice(0, count)
    .sort(byTime);
}
