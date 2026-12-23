/**
 * Scrapbooking: turn collected memories into a canonical `Story` — the unit that
 * plays on the globe, saves back into Companion Memory (social sharing rides the
 * event's `sharingLevel`), and carries agent provenance when a curator built it.
 *
 * `ScrapbookEntry` is deliberately plain data (no viewer types) so agents and
 * other surfaces can call these too.
 */
import { STORY_SCHEMA_ID, type MediaItem, type Story, type TravelFromPrevious, type Visibility } from './schema.js';
import { loadStory } from './normalize.js';

export interface ScrapbookEntry {
  id: string;
  title: string;
  narrative?: string;
  /** Human place label ("Reykjavík, Iceland"). */
  place?: string;
  timeMs: number;
  timeEstimated?: boolean;
  /** The source's own bare date, written back as it was. */
  dateText?: string;
  /** The source had no date: `timeMs` only orders the entry and is never written. */
  undated?: boolean;
  durationMinutes?: number;
  /** Explicit choice using the source entry id, before scene ids are assigned. */
  travelFromPrevious?: TravelFromPrevious;
  lat?: number;
  lon?: number;
  people?: string[];
  media?: { url?: string; thumbnailUrl?: string; kind?: 'image' | 'video' | 'image-set' };
}

export interface ScrapbookOptions {
  id?: string;
  title?: string;
  visibility?: Visibility;
  /** Set when a curator (not the user by hand) assembled the story. */
  curatedBy?: string;
}

const isHttp = (u?: string): u is string => !!u && /^https?:\/\//i.test(u);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type CalendarDate = { year: number; month?: number; day?: number };

/** The date an entry is known by, and only as much of it as is known. */
function calendar(entry: ScrapbookEntry): CalendarDate {
  if (entry.dateText) {
    const [year, month, day] = entry.dateText.split('-').map(Number);
    return { year: year!, month: month ? month - 1 : undefined, day };
  }
  const d = new Date(entry.timeMs);
  return { year: d.getUTCFullYear(), month: d.getUTCMonth(), day: d.getUTCDate() };
}

const monthDay = ({ month, day }: CalendarDate) => `${MONTHS[month!]} ${day}`;
const full = (date: CalendarDate) => date.month == null ? `${date.year}`
  : date.day == null ? `${MONTHS[date.month]} ${date.year}` : `${monthDay(date)}, ${date.year}`;

/** "Mar 14–20, 2026", "Mar 1927", "1923–1926". */
function dateRange(a: CalendarDate, b: CalendarDate): string {
  if (full(a) === full(b)) return full(a);
  if (a.day == null || b.day == null || a.year !== b.year) return `${full(a)}–${full(b)}`;
  return a.month === b.month ? `${monthDay(a)}–${b.day}, ${b.year}` : `${monthDay(a)}–${monthDay(b)}, ${b.year}`;
}

const writtenTime = (e: ScrapbookEntry): string | undefined =>
  e.undated ? undefined : e.dateText ?? new Date(e.timeMs).toISOString();

/** "Reykjavík → San Francisco · Mar 14–20, 2026" (falls back gracefully). */
export function journeyTitle(entries: ScrapbookEntry[]): string {
  if (entries.length === 0) return 'My journey';
  // A stop with no date has no claim on either end of the arc or the range.
  const dated = entries.filter((e) => !e.undated);
  const sorted = [...(dated.length ? dated : entries)].sort((a, b) => a.timeMs - b.timeMs);
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const from = (first.place ?? first.title).split(',')[0]!.trim();
  const to = (last.place ?? last.title).split(',')[0]!.trim();
  const arc = from === to ? from : `${from} → ${to}`;
  if (!dated.length || first.timeEstimated || last.timeEstimated) return arc;
  return `${arc} · ${dateRange(calendar(first), calendar(last))}`;
}

/** Local-solar time-of-day word at a longitude (≈1h per 15°). */
function todWord(ms: number, lon?: number): string {
  const h = new Date(ms + ((lon ?? 0) / 15) * 3_600_000).getUTCHours();
  if (h < 6 || h >= 20) return 'Night';
  if (h < 8) return 'Dawn';
  if (h < 17) return 'Daylight';
  return 'Dusk';
}

/** Build a valid, renderable `Story` from collected entries (chronological). */
/** By time, with places that have no date after the rest: `timeMs` only parks
 * them, on an instant the latest dated stop can share. */
const inOrder = (a: ScrapbookEntry, b: ScrapbookEntry) =>
  Number(!!a.undated) - Number(!!b.undated) || a.timeMs - b.timeMs;

/**
 * A stable id for a *set* of memories. The story id becomes the server-side
 * idempotency key (sourceId), so it has to change when the set changes —
 * keying only on the first entry + count made two different journeys that
 * happen to share a first memory and a length collide, and the second save
 * silently overwrote the first.
 */
function scrapbookId(sorted: ScrapbookEntry[]): string {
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

export function buildScrapbookStory(entries: ScrapbookEntry[], opts: ScrapbookOptions = {}): Story {
  const sorted = [...entries].sort(inOrder);
  const visibility = opts.visibility ?? 'private';
  const id = opts.id ?? scrapbookId(sorted);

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
      capturedAt: e.timeEstimated ? undefined : writtenTime(e),
      location: { lat: e.lat, lon: e.lon },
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
    timeEstimated: e.timeEstimated,
    durationMinutes: e.durationMinutes,
    // Selection or reordering can change the previous stop. Never attach a
    // correction to a different leg or include the id of an omitted memory.
    ...(e.travelFromPrevious && e.travelFromPrevious.fromId === sorted[i - 1]?.id
      ? { travelFromPrevious: { fromId: `sb-${e.travelFromPrevious.fromId}`, mode: e.travelFromPrevious.mode } }
      : {}),
    ...(e.lat != null && e.lon != null
      ? { camera: { location: { lat: e.lat, lon: e.lon }, range: 1_800_000 } }
      : {}),
  }));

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
    // With nothing dated, say when it was put together. Without this it saves
    // to Memory as 1970.
    ...(timeline ? { timeline } : { createdAt: new Date().toISOString() }),
    media,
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
      (e.timeEstimated || e.dateText
        ? `Stop ${i + 1} of ${sorted.length}${e.place ? ` at ${e.place}` : ''}.`
        : `${todWord(e.timeMs, e.lon)}${e.place ? ` over ${e.place}` : ''} — stop ${i + 1} of ${sorted.length} on this journey.`),
  }));
  return buildScrapbookStory(narrated, { ...opts, title: opts.title ?? journeyTitle(narrated), curatedBy: 'atlas-curator' });
}
