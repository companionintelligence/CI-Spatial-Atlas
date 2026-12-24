import { civilTime, photoZone, storyInstant, writtenInstant } from './civilTime.js';
import { mediaTitle } from './browse.js';
/**
 * Derive the redesign shell's view-model from a loaded Story. The Story is the
 * same 4D unit CI-Server Memory produces (docs/REDESIGN.md); here we shape it
 * into the stats / scrapbook / inspector / time-machine / globe the UI renders.
 */
import { storyEntities, timelineBounds, sceneNarrative, sceneHighlightIds, normalizeCamera, type Story, type TravelFromPrevious } from '@companion-atlas/story';
import { isInlinePhoto } from '../ui/safeUrl.js';
import { LOCAL_STORY_ID, listsWithoutDate } from '../story/localStory.js';

export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';

export interface AtlasMedia {
  url?: string;
  thumbnailUrl?: string;
  kind?: 'image' | 'video' | 'image-set';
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
  /** Explicit user choice, only valid for the original pair of stops. */
  travelFromPrevious?: TravelFromPrevious;
  whenDate: string; // "Jun 17, 2019"
  whenTime: string; // "7:41 PM" — historical local time at the memory's place; '' when the story gave none
  /** The story's own bare date ("1923-03-19", "1926"), when it gave no time of day. */
  dateText?: string;
  /** The story gave no date. `timeMs` only places the stop on the playback clock. */
  undated?: boolean;
  /** Undated while the clock has a span of its own, so the clock never picks it. */
  offClock?: boolean;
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

/** A place the person returned to, aggregated from the loaded memories. */
export interface AtlasPlaceSummary {
  id: string;
  name: string;
  visits: number;
  firstMs: number;
  lastMs: number;
  memories: AtlasMemory[];
}

export interface AtlasModel {
  title: string;
  stats: { memories: number; places: number; years: number };
  memories: AtlasMemory[];
  focused: AtlasMemory | null;
  timeline: { startMs: number; stopMs: number; ticks: { label: string; ms: number }[] };
  /** Story items a pin already stands on, so the globe need not draw them again. */
  pinnedItemIds: ReadonlySet<string>;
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
  const shiftMs = ((lon ?? 0) / 15) * 3_600_000;
  const d = new Date(ms + shiftMs);
  const h = d.getUTCHours();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return {
    whenDate: `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`,
    whenTime: `${h12}:${mm} ${h < 12 ? 'AM' : 'PM'}`,
    tod: timeOfDay(h),
  };
}

/** "Mar 19, 1923", "Mar 1927" or "1926": as much of a date as was written. */
export function dateLabel(text: string): string {
  const [year, month, day] = text.split('-').map(Number);
  if (!month) return String(year);
  return day ? `${MONTHS[month - 1]} ${day}, ${year}` : `${MONTHS[month - 1]} ${year}`;
}

/** The time half of a date line: empty when the story gave no time of day. */
export function whenClock(m: Pick<AtlasMemory, 'whenTime' | 'zoneLabel' | 'lon' | 'timeEstimated' | 'dateText' | 'undated'>): string {
  if (m.undated || m.dateText) return '';
  if (m.timeEstimated) return 'Time estimated';
  return m.whenTime + ' ' + (m.zoneLabel ?? (m.lon == null ? 'UTC' : 'solar'));
}

/** A memory's date, followed by its time only when the story has one. */
export function whenLine(m: Parameters<typeof whenClock>[0] & Pick<AtlasMemory, 'whenDate'>): string {
  return [m.whenDate, whenClock(m)].filter(Boolean).join(' · ');
}

type TimeLike = string | { at?: string; start?: string; end?: string; stop?: string } | undefined;
const written = (t: TimeLike) => typeof t === 'string' ? t : (t?.at ?? t?.start);
/** Where a story time falls on the clock at its place; +Infinity when it has none.
 * `local` keeps the text of one written without a zone. */
function timeSpec(t: TimeLike, lat?: number, lon?: number): { ms: number; dateText?: string; local?: string } {
  const text = written(t);
  const { ms, precision, local } = storyInstant(text, lat, lon);
  if (!Number.isFinite(ms)) return { ms: Number.POSITIVE_INFINITY };
  return { ms, ...(precision ? { dateText: text } : {}), ...(local ? { local: text } : {}) };
}
const byTime = (a: { timeMs: number }, b: { timeMs: number }) => (a.timeMs === b.timeMs ? 0 : a.timeMs < b.timeMs ? -1 : 1);

/** A source interval can supply dwell time even without a separate duration. */
function stopDuration(minutes: number | undefined, time: TimeLike): number | undefined {
  if (minutes != null) return Number.isFinite(minutes) && minutes >= 0 ? minutes : undefined;
  const end = typeof time === 'object' ? time.stop ?? time.end : undefined;
  if (!end || typeof time !== 'object') return undefined;
  // Both ends as written, so a span of bare dates still counts whole days.
  const elapsed = Date.parse(end) - Date.parse(time.at ?? time.start ?? '');
  return Number.isFinite(elapsed) && elapsed >= 0 ? elapsed / 60_000 : undefined;
}

const locKey = (lat: number, lon: number) => `${lat.toFixed(3)},${lon.toFixed(3)}`;
type Spot = { lat: number; lon: number };
// Within about 100 m: one place, as far as a pin is concerned.
const samePlace = (a: Spot, b: Spot) => Math.abs(a.lat - b.lat) < 0.001 &&
  Math.abs(a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180) < 0.001;

/** Where a scene's pin goes. A nested `location` names what is shown. A captured
 * view records where the eye stood, which is not what a tilted view looks at, so
 * a scene that holds a located item takes that item's place. */
function scenePin(camera: Story['scenes'][number]['camera'], eye: Spot | undefined, held: Spot | undefined): Spot | undefined {
  return camera?.location ?? (eye && (held ?? eye));
}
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

/** Attach portable stills only to a local download or same-tab XR handoff.
 * Keep the original story used by the Memory write path free of local bytes.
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
      id, kind: 'image', uri, location, caption: scene.title, locationName: scene.place,
      capturedAt: !scene.timeEstimated && typeof scene.time === 'string' ? scene.time : undefined,
    });
    return { ...scene, mediaIds: [id] };
  });
  return media.length === (story.media?.length ?? 0) ? story : { ...story, scenes, media };
}

export function deriveModel(story: Story): AtlasModel {
  const entities = storyEntities(story);
  const bounds = timelineBounds(story);
  let startMs = Date.parse(bounds.start);
  let stopMs = Date.parse(bounds.stop);

  // A place can host many visits. Match media and historical conditions by
  // identity first. Only infer a scene's source from unambiguous coordinates.
  type Visit = { media?: AtlasMedia; tags?: string[]; place?: string; people?: string[]; weather?: unknown };
  const byId = new Map<string, Visit>();
  const byLoc = new Map<string, Visit | null>();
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
    }
  }

  const positions = new Map<string, Spot>();
  const timed = new Set<string>();
  for (const e of entities) {
    if ('position' in e && e.position) positions.set(e.id, e.position);
    if (written(e.time as TimeLike)) timed.add(e.id);
  }
  const pinnedItemIds = new Set<string>();
  // Items a scene stands for, which are not listed a second time beside it.
  const covered = new Set<string>();
  // Times written without a zone, by memory, to hold them to an authored range.
  const localTimes = new Map<string, string>();

  // Scenes are the narrative "memories" (sorted chronologically = journey order).
  // Either camera form: scenes captured from a view carry a flat lon/lat.
  const scenes = story.scenes.map((sc) => {
    const eye = normalizeCamera(sc.camera)?.location;
    const highlights = sceneHighlightIds(sc);
    const pin = scenePin(sc.camera, eye, highlights.flatMap((id) => positions.get(id) ?? [])[0]);
    for (const id of highlights) {
      const at = positions.get(id);
      if (!pin || !at || !samePlace(pin, at)) continue;
      pinnedItemIds.add(id);
      // A scene with no time of its own does not stand in for a dated item.
      if (highlights.length === 1 && (written(sc.time as TimeLike) || !timed.has(id))) covered.add(id);
    }
    const when = timeSpec(sc.time, eye?.lat, eye?.lon);
    if (when.local) localTimes.set(sc.id, when.local);
    return { sc, eye, loc: pin, when };
  }).sort((a, b) => byTime({ timeMs: a.when.ms }, { timeMs: b.when.ms }));
  let memories: AtlasMemory[] = scenes.map(({ sc, eye, loc, when }, i) => {
    const ms = when.ms;
    // Early scrapbook exports gave media a predictable id but left the link
    // off the scene. Never borrow another visit's photo by location.
    const scrapbook = story.provenance?.source === 'companion-atlas' && sc.id.startsWith('sb-');
    const ids = scrapbook && !sc.itemIds && !sc.items && !sc.mediaIds
      ? ['sb-media-' + sc.id.slice(3)]
      : sceneHighlightIds(sc);
    // Older projected scenes retain media ids and timestamps but omit the
    // source clock flag. A nearby photo alone cannot establish a time match.
    const media = ids.length === 1 ? source.get(ids[0]!) : undefined;
    const timedSource = media?.capturedAt && storyInstant(media.capturedAt, eye?.lat, eye?.lon).ms === ms ? media : undefined;
    const refs = ids.map(id => byId.get(id));
    const extra = ids.length
      ? refs.find(v => v?.media) ?? refs.find(Boolean)
      : !scrapbook && loc ? byLoc.get(locKey(loc.lat, loc.lon)) : undefined;
    return {
      id: sc.id,
      title: sc.title ?? `Memory ${i + 1}`,
      narrative: sceneNarrative(sc),
      timeMs: ms,
      timeEstimated: Number.isFinite(ms) ? sc.timeEstimated ?? timedSource?.timeEstimated : true,
      dateText: when.dateText,
      travelFromPrevious: sc.travelFromPrevious,
      ...solarLocal(Number.isFinite(ms) ? ms : startMs, eye?.lon),
      lat: loc?.lat,
      lon: loc?.lon,
      // The zone the time was read in, which is the one the editor shows it in.
      timeZone: photoZone(eye?.lat, eye?.lon),
      place: sc.place ?? extra?.place,
      gradient: GRADIENTS[i % GRADIENTS.length]!,
      media: extra?.media,
      tags: extra?.tags,
      people: extra?.people,
      weather: extra?.weather,
      placeId: (sc as { placeId?: string }).placeId,
      category: (sc as { category?: string }).category,
      durationMinutes: stopDuration(sc.durationMinutes, sc.time) ?? timedSource?.durationMinutes,
    };
  });

  // Fallback: a CI-Server memory query yields located media/markers with no
  // authored scenes — project those entities into memories so every memory
  // surface (scrapbook / inspector / time-machine / globe) still populates.
  // The local atlas's own export holds both the stops it listed and the scenes
  // written over them, so reopening it must not let the scenes hide the stops.
  if (memories.length === 0 || story.id === LOCAL_STORY_ID) {
    const located: { id: string; title?: string; description?: string; place?: string; lat: number; lon: number; ms: number; dateText?: string; timeEstimated?: boolean; media?: AtlasMedia; tags?: string[]; placeId?: string; category?: string; durationMinutes?: number; sourceKind?: string; itemType?: string; weather?: unknown }[] = [];
    for (const e of entities) {
      const pos = 'position' in e ? e.position : undefined;
      if (!pos || covered.has(e.id)) continue;
      const { ms, dateText, local } = timeSpec(e.time, pos.lat, pos.lon);
      if (Number.isFinite(ms) || listsWithoutDate(e)) {
        pinnedItemIds.add(e.id);
        if (local) localTimes.set(e.id, local);
        const extra = byId.get(e.id);
        const media = source.get(e.id);
        const ex = e as { placeId?: string; placeName?: string; category?: string; durationMinutes?: number };
        located.push({
          id: e.id, title: e.title, description: e.description,
          // The resolved Place name beats the per-event label, which is often
          // the event's own title echoed back.
          place: ex.placeName ?? extra?.place,
          lat: pos.lat, lon: pos.lon, ms, dateText, media: extra?.media, tags: extra?.tags ?? e.tags,
          placeId: ex.placeId, category: ex.category, timeEstimated: Number.isFinite(ms) ? media?.timeEstimated : true,
          durationMinutes: stopDuration(ex.durationMinutes ?? media?.durationMinutes, e.time),
          sourceKind: e.source?.kind, itemType: e.type,
          weather: e.source?.weather ?? extra?.weather,
        });
      }
    }
    located.sort((a, b) => byTime({ timeMs: a.ms }, { timeMs: b.ms }));
    const stops: AtlasMemory[] = located.map((x, i) => ({
      id: x.id,
      title: x.title ?? `Memory ${i + 1}`,
      narrative: x.description,
      timeMs: x.ms,
      timeEstimated: x.timeEstimated,
      dateText: x.dateText,
      ...solarLocal(Number.isFinite(x.ms) ? x.ms : startMs, x.lon),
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
    memories = [...memories, ...stops].sort(byTime);
  }

  if (story.timeline) {
    // A bound written without an offset is on the stops' clock, not the reader's.
    const placed = memories.filter((m) => Number.isFinite(m.timeMs) && m.lat != null);
    const from = story.timeline.start;
    const to = story.timeline.stop ?? story.timeline.end ?? from;
    startMs = Date.parse(writtenInstant(from, placed[0], 'start'));
    stopMs = Date.parse(writtenInstant(to, placed.at(-1), 'end'));
    // A stop can still fall just outside, in another zone from the one a bound
    // was read in. Widen only for one whose written time is inside the written
    // range, so that a deliberately narrower range stays narrow.
    const plain = (text: string) => text.replace(' ', 'T');
    const within = (text: string) => {
      const low = plain(from).slice(0, text.length);
      const high = plain(to).slice(0, text.length);
      return plain(text).slice(0, low.length) >= low && plain(text).slice(0, high.length) <= high;
    };
    for (const { id, timeMs } of memories) {
      const text = localTimes.get(id);
      // A year or month is not inside a range just because the range is in it.
      if (!text || text.length < 10 || !within(text)) continue;
      startMs = Math.min(startMs, timeMs);
      stopMs = Math.max(stopMs, timeMs);
    }
  } else {
    // Bounds must come from the instants things are shown at. Bare dates and
    // times without an offset read differently in the raw data, which would
    // leave stops off the clock or label its ends with days nobody wrote.
    let first = Infinity;
    let last = -Infinity;
    // A loop, not Math.min(...): a recorded track can hold more samples than
    // a call can take as arguments.
    const reach = (ms: number) => {
      if (!Number.isFinite(ms)) return;
      first = Math.min(first, ms);
      last = Math.max(last, ms);
    };
    for (const memory of memories) reach(memory.timeMs);
    // Also everything that is drawn without being listed: shapes, and the items
    // a scene stands for.
    for (const entity of entities) {
      if (entity.type === 'track') {
        for (const sample of entity.path) reach(Date.parse(sample.time));
        continue;
      }
      const at = 'position' in entity ? entity.position : 'positions' in entity ? entity.positions[0] : undefined;
      reach(storyInstant(written(entity.time as TimeLike), at?.lat, at?.lon).ms);
    }
    if (first <= last) {
      startMs = first;
      stopMs = last;
    }
  }
  // Undated stops sit at the end of the clock, in the order they were listed.
  for (const memory of memories) {
    if (Number.isFinite(memory.timeMs)) continue;
    Object.assign(memory, { undated: true, offClock: stopMs > startMs, timeMs: stopMs, ...solarLocal(stopMs, memory.lon) });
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
  for (const memory of memories) {
    if (memory.undated) {
      Object.assign(memory, { whenDate: 'Date unknown', whenTime: '' });
      continue;
    }
    const zone = memory.timeZone ?? photoZone(memory.lat, memory.lon);
    if (zone && Number.isFinite(memory.timeMs)) {
      const { whenDate, whenTime, zoneLabel } = civilTime(memory.timeMs, zone);
      Object.assign(memory, { timeZone: zone, zoneLabel, whenDate, whenTime });
    }
    if (memory.dateText) Object.assign(memory, { whenDate: dateLabel(memory.dateText), whenTime: '', zoneLabel: undefined });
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
      return `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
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
    timeline: { startMs, stopMs, ticks },
    pinnedItemIds,
  };
}

/** The stops a journey takes from chosen scenes: only those, although a local
 * export also lists the places in its file. */
export function sceneStops(base: Story, scenes: Story['scenes']): AtlasMemory[] {
  const chosen = new Set(scenes.map((scene) => scene.id));
  return deriveModel({ ...base, scenes }).memories.filter((memory) => chosen.has(memory.id));
}

/** The moment whose story segment is active at `ms`. On a route, the next
 * place must not become current halfway through the flight just because it is
 * now closer in time. Also works for unsorted archive queries. */
export function activeMemoryAt(memories: readonly AtlasMemory[], ms: number, reverse = false): AtlasMemory | null {
  let first: AtlasMemory | null = null;
  let passed: AtlasMemory | null = null;
  const direction = reverse ? -1 : 1;
  // A stop with no date is only placed on the clock, so the clock never picks
  // it while there is a dated one to show.
  const dated = memories.some((m) => m.undated) ? memories.filter((m) => !m.undated) : memories;
  // With none, it picks one only if they are all it holds: a recorded track or a
  // drawn shape plays through without opening any.
  if (!dated.length) return [...memories].reverse().find((m) => !m.offClock) ?? null;
  for (const memory of dated) {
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
/** The earlier or later of two visit times, either of which may be unknown. */
export const visitBound = (pick: (a: number, b: number) => number, a: number, b: number) =>
  Number.isFinite(a) ? (Number.isFinite(b) ? pick(a, b) : a) : b;

export function placeSummaries(memories: AtlasMemory[]): AtlasPlaceSummary[] {
  const byPlace = new Map<string, AtlasPlaceSummary>();
  for (const m of memories) {
    // An undated visit counts, but its place on the clock is not a date.
    const when = m.undated ? NaN : m.timeMs;
    const key = m.placeId ?? (m.place ? `name:${m.place}` : null);
    if (!key) continue;
    const cur = byPlace.get(key);
    if (cur) {
      cur.visits += 1;
      cur.firstMs = visitBound(Math.min, cur.firstMs, when);
      cur.lastMs = visitBound(Math.max, cur.lastMs, when);
      cur.memories.push(m);
    } else {
      byPlace.set(key, {
        id: key,
        name: m.place ?? m.title, // only reached when m.place exists (see key guard)
        visits: 1,
        firstMs: when,
        lastMs: when,
        memories: [m],
      });
    }
  }
  return [...byPlace.values()].sort((a, b) => b.visits - a.visits);
}

/** The memory nearest in time, including one still in the future. Useful for
 * the browse-around-time strip; active journey state uses `activeMemoryAt`. */
export function nearestMemory(memories: AtlasMemory[], ms: number): AtlasMemory | null {
  let best: AtlasMemory | null = null;
  let bd = Infinity;
  // Stops with no date are passed over as `activeMemoryAt` passes over them.
  const dated = memories.filter((m) => !m.undated);
  for (const m of dated.length ? dated : memories.filter((m) => !m.offClock)) {
    const dd = Math.abs(m.timeMs - ms);
    if (dd < bd) { bd = dd; best = m; }
  }
  return best;
}

/** The `count` memories nearest in time to `ms`, returned in chronological order
 *  (drives the time-window scrapbook so scrubbing repopulates the frames). */
export function memoriesAround(memories: AtlasMemory[], ms: number, count: number): AtlasMemory[] {
  return [...memories]
    .sort((a, b) => Math.abs(a.timeMs - ms) - Math.abs(b.timeMs - ms))
    .slice(0, count)
    .sort((a, b) => a.timeMs - b.timeMs);
}
