/**
 * Scrapbooking: turn collected memories into a canonical `Story` — the unit that
 * plays on the globe, saves back into Companion Memory, and carries agent
 * provenance when a curator built it.
 *
 * `ScrapbookEntry` is deliberately plain data (no viewer types) so agents and
 * other surfaces can call these too.
 */
import {
  STORY_SCHEMA_ID, type Item, type MediaItem, type Story, type TrackSample, type TravelFromPrevious, type Visibility,
} from './schema.js';
import { dayOnly, dayOnlyName, loadStory, yearName, type DayOnly } from './normalize.js';

/** The id of a track that a journey keeps for the recorded way to one stop: this, then the stop's entry id. */
export const RECORDED_ROUTE_ID = 'sb-route:';

export interface ScrapbookEntry {
  id: string;
  title: string;
  narrative?: string;
  /** Human place label ("Reykjavík, Iceland"). */
  place?: string;
  timeMs: number;
  /** Nobody knows the hour, and without `day` not even the date. */
  timeEstimated?: boolean;
  /** The date at its place, as far as it is known: "2019-06-17", or "2019-06" or "2019". Without it a time counts by the sun. */
  day?: string;
  /** The story gives no date. `timeMs` only puts the entry somewhere on the clock, and is never written down. */
  undated?: boolean;
  durationMinutes?: number;
  /** Explicit choice using the source entry id, before scene ids are assigned. */
  travelFromPrevious?: TravelFromPrevious;
  /** The way from the previous entry as the person's location history recorded it (see ./recordedLegs). */
  routeFromPrevious?: { fromId: string; path: TrackSample[] };
  lat?: number;
  lon?: number;
  people?: string[];
  media?: {
    url?: string;
    thumbnailUrl?: string;
    kind?: 'image' | 'video' | 'image-set';
    /** A photo attached to a visit can have a different capture point from the stop. */
    location?: { lat: number; lon: number };
  };
}

export interface ScrapbookOptions {
  id?: string;
  /** Tells an entry from those of every other journey, where its id does not. */
  nameOf?: (id: string) => string;
  title?: string;
  visibility?: Visibility;
  /** Set when a curator (not the user by hand) assembled the story. */
  curatedBy?: string;
}

const isHttp = (u?: string): u is string => !!u && /^https?:\/\//i.test(u);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const day = (d: Date): string => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;

/** The local time by the sun, in the UTC fields of a date (≈1h per 15°). */
const bySun = (ms: number, lon = 0): Date => new Date(ms + (lon / 15) * 3_600_000);

/** The date of an entry at its place, as its card has it, and only as much of it as is known. */
const dateOf = (e: ScrapbookEntry): Pick<DayOnly, 'ms' | 'unit'> | undefined =>
  dayOnly(e.day) ?? (e.timeEstimated || e.undated ? undefined : { ms: bySun(e.timeMs, e.lon).getTime(), unit: 'day' });

/** By time. What has no date comes last, since its `timeMs` says nothing. */
const inOrder = (a: ScrapbookEntry, b: ScrapbookEntry): number =>
  Number(!!a.undated) - Number(!!b.undated) || a.timeMs - b.timeMs;

/** The time as the story keeps it: no more exact than it is known. */
const writtenTime = (e: ScrapbookEntry): string | undefined =>
  e.undated ? undefined : (e.timeEstimated && e.day) || new Date(e.timeMs).toISOString();

/** "Reykjavík → San Francisco · Mar 14–20, 2026" (falls back gracefully). */
export function journeyTitle(entries: ScrapbookEntry[]): string {
  if (entries.length === 0) return 'My journey';
  // Nobody knows whether a stop without a date was the first or the last one.
  const dated = entries.filter(dateOf);
  const sorted = [...(dated.length ? dated : entries)].sort(inOrder);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const from = (first.place ?? first.title).split(',')[0]!.trim();
  const to = (last.place ?? last.title).split(',')[0]!.trim();
  const arc = from === to ? from : `${from} → ${to}`;
  const ends = [dateOf(first), dateOf(last)].filter((date) => !!date);
  if (ends.length < 2) return arc;
  // Across the date line the later stop can have the earlier date.
  ends.sort((one, other) => one.ms - other.ms);
  const [a, b] = ends.map(({ ms }) => new Date(ms)) as [Date, Date];
  const names = [...new Set(ends.map(dayOnlyName))];
  if (names.length < 2 || ends.some(({ unit }) => unit !== 'day') || a.getUTCFullYear() !== b.getUTCFullYear()) {
    return `${arc} · ${names.join('–')}`;
  }
  const year = yearName(b.getUTCFullYear());
  const range = a.getUTCMonth() === b.getUTCMonth()
    ? `${day(a)}–${b.getUTCDate()}, ${year}` // same month: "Mar 14–20"
    : `${day(a)}–${day(b)}, ${year}`;
  return `${arc} · ${range}`;
}

/** Local-solar time-of-day word. */
function todWord(ms: number, lon?: number): string {
  const h = bySun(ms, lon).getUTCHours();
  if (h < 6 || h >= 20) return 'Night';
  if (h < 8) return 'Dawn';
  if (h < 17) return 'Daylight';
  return 'Dusk';
}

/**
 * A stable id for a *set* of memories or scenes. The story id becomes the
 * server-side idempotency key (sourceId), so it has to change when the set
 * changes — keying only on the first entry + count made two different journeys
 * that happen to share a first memory and a length collide, and the second save
 * silently overwrote the first. The order counts too: pass it sorted.
 */
export function scrapbookId(sorted: readonly { id: string }[]): string {
  if (sorted.length === 0) return 'scrapbook-empty';
  // FNV-1a over the ordered id list — deterministic, no deps, collision-resistant
  // enough for an idempotency key.
  // The separator is written as the escape '\x00', not a raw NUL byte: a literal
  // NUL in the source makes git classify this file as binary (no diff, no blame).
  // Do not swap it for a printable character — that rehashes every existing story
  // id, and the id is the createEvent dedup key (see createEventInputFromStory).
  let h = 0x811c9dc5;
  for (const c of sorted.map((e) => e.id).join('\x00')) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `scrapbook-${sorted.length}-${h.toString(36)}`;
}

/** Build a valid, renderable `Story` from collected entries (chronological). */
export function buildScrapbookStory(entries: ScrapbookEntry[], opts: ScrapbookOptions = {}): Story {
  const sorted = [...entries].sort(inOrder);
  const visibility = opts.visibility ?? 'private';
  const id = opts.id ?? scrapbookId(opts.nameOf ? sorted.map((entry) => ({ id: opts.nameOf!(entry.id) })) : sorted);

  const media: MediaItem[] = [];
  const mediaIds = new Map<ScrapbookEntry, string[]>();
  for (const e of sorted) {
    if (e.lat == null || e.lon == null) continue;
    const uri = isHttp(e.media?.url) ? e.media!.url! : isHttp(e.media?.thumbnailUrl) ? e.media!.thumbnailUrl! : undefined;
    if (!uri) continue; // scene still carries the place via its camera
    const mediaId = `sb-media-${e.id}`;
    mediaIds.set(e, [mediaId]);
    media.push({
      id: mediaId,
      kind: e.media?.kind === 'video' ? 'video' : 'image',
      uri,
      thumbnailUri: isHttp(e.media?.thumbnailUrl) ? e.media!.thumbnailUrl : undefined,
      caption: e.title,
      description: e.narrative,
      locationName: e.place,
      capturedAt: dateOf(e) && writtenTime(e),
      location: e.media?.location ?? { lat: e.lat, lon: e.lon },
      people: e.people,
    });
  }

  const scenes = sorted.map((e, i) => ({
    id: `sb-${e.id}`,
    mediaIds: mediaIds.get(e) ?? [],
    title: e.title,
    place: e.place,
    narrative: e.narrative,
    time: writtenTime(e),
    timeEstimated: e.undated ? undefined : e.timeEstimated,
    durationMinutes: e.durationMinutes,
    // Selection or reordering can change the previous stop. Never attach a
    // correction to a different leg or include the id of an omitted memory.
    ...(e.travelFromPrevious && e.travelFromPrevious.fromId === sorted[i - 1]?.id
      ? { travelFromPrevious: {
        fromId: `sb-${e.travelFromPrevious.fromId}`, mode: e.travelFromPrevious.mode,
        ...(e.travelFromPrevious.source ? { source: e.travelFromPrevious.source } : {}),
      } }
      : {}),
    ...(e.lat != null && e.lon != null
      ? { camera: { location: { lat: e.lat, lon: e.lon }, range: 1_800_000 } }
      : {}),
  }));

  // The same rule for a recorded way: it belongs to this pair of stops. A hidden connection has none.
  // Its points are already in Memory's location history, so an export to Memory does not write them again.
  const routes = sorted.flatMap((e, i): Item[] => (
    e.routeFromPrevious && e.routeFromPrevious.fromId === sorted[i - 1]?.id && e.routeFromPrevious.path.length > 1
      && !(e.travelFromPrevious?.fromId === e.routeFromPrevious.fromId && e.travelFromPrevious.mode === 'skip')
      ? [{
        id: RECORDED_ROUTE_ID + e.id, type: 'track', title: 'Recorded route', path: e.routeFromPrevious.path,
        source: { kind: 'ci-memory' },
      }]
      : []));

  const dated = sorted.filter((e) => !e.undated);
  const timeline = dated.length
    ? { start: new Date(dated[0]!.timeMs).toISOString(), stop: new Date(dated[dated.length - 1]!.timeMs).toISOString() }
    : undefined;

  return loadStory({
    schema: STORY_SCHEMA_ID,
    id,
    title: opts.title ?? journeyTitle(sorted),
    visibility,
    access: { visibility },
    // Without any date, the clock would stand at the start of 1970.
    ...(timeline ? { timeline } : { createdAt: new Date().toISOString() }),
    media,
    ...(routes.length ? { items: routes } : {}),
    scenes,
    provenance: opts.curatedBy
      ? { kind: 'ci-memory', source: 'companion-atlas', agent: opts.curatedBy }
      : { kind: 'manual', source: 'companion-atlas' },
  });
}

/**
 * The on-device curator: fill in missing narratives from what the memory knows
 * (place + local solar time), title the journey, and stamp agent provenance.
 * Deterministic and local — the hook where a Companion LLM curator plugs in.
 */
export function curateJourney(entries: ScrapbookEntry[], opts: Omit<ScrapbookOptions, 'curatedBy'> = {}): Story {
  const sorted = [...entries].sort(inOrder);
  const narrated = sorted.map((e, i) => ({
    ...e,
    narrative:
      e.narrative ??
      (e.timeEstimated || e.undated
        ? `Stop ${i + 1} of ${sorted.length}${e.place ? ` at ${e.place}` : ''}.`
        : `${todWord(e.timeMs, e.lon)}${e.place ? ` over ${e.place}` : ''} — stop ${i + 1} of ${sorted.length} on this journey.`),
  }));
  return buildScrapbookStory(narrated, { ...opts, title: opts.title ?? journeyTitle(narrated), curatedBy: 'atlas-curator' });
}
