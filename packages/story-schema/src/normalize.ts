/**
 * Consolidation layer: detect a legacy document's shape and normalize it into
 * the canonical `Story`. This is what makes "one repo, one schema" real —
 * historical Atlas `Story` docs AND CI-Earth-2 `Scrapbook` docs both load here.
 *
 * Dependency-free apart from the canonical Zod schema (used for the final parse).
 */
import { LayerAttribution, LayerFormat, Story, STORY_SCHEMA_ID } from './schema.js';
import type {
  Camera,
  Item,
  Layer,
  LayerAttribution as LayerAttributionT,
  LayerFormat as LayerFormatT,
  MediaItem,
  Scene,
  Story as StoryT,
} from './schema.js';
import type { LegacyScrapbook, StoryFormat } from './legacy.js';

/** Which of the historical shapes is this document? */
export function detectFormat(doc: unknown): StoryFormat {
  if (typeof doc !== 'object' || doc === null) return 'unknown';
  const d = doc as Record<string, unknown>;
  if (d.schema === STORY_SCHEMA_ID) {
    // Canonical if it already carries typed `items`; otherwise a legacy Atlas
    // `Story` that leads with `media` (both validate as canonical — the split is
    // informational only).
    return Array.isArray(d.items) ? 'canonical' : 'atlas';
  }
  if (typeof d.version === 'string' && Array.isArray(d.items)) return 'scrapbook';
  return 'unknown';
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** What programs write when they have no date: the zero of Go and .NET, of databases and of PHP, and the last day of .NET and of JavaScript. */
const NO_DATE = ['0001-01-01', '0000-01-01', '-000001-11-30', '9999-12-31', '+275760-09-13'].map((day) => Date.parse(day));

/** A year as people write it. The one before 1 is 1 BC. */
export const yearName = (year: number): string => (year > 0 ? String(year) : `${1 - year} BC`);

/** A time without a time zone. Databases write a space before the hour. */
const WALL_TIME = /^((?:-?\d{4}|[+-]\d{6})(?:-\d\d){0,2})[T ](\d\d:\d\d(?::\d\d(?:\.\d+)?)?)$/;

/** An instant as text → epoch ms, or NaN where the text holds no date. Without a time zone it is UTC, whoever reads it. */
export function instantMs(text: string): number {
  // `Date` wants six digits for a year before 1, and reads -0044-03-15 as March 2044.
  const ms = Date.parse(text.replace(WALL_TIME, '$1T$2Z').replace(/^-(\d{4})(?!\d)/, '-00$1'));
  // Zero in another time zone is up to half a day away.
  return NO_DATE.some((none) => Math.abs(ms - none) < 1.5 * DAY) ? NaN : ms;
}

/** What the clocks said at a time without a time zone, as if it were UTC. Other times have an instant of their own. */
export function wallTime(text: string): number | undefined {
  const ms = WALL_TIME.test(text) ? instantMs(text) : NaN;
  return Number.isNaN(ms) ? undefined : ms;
}

const timeText = (time: unknown): string | undefined =>
  typeof time === 'string'
    ? time
    : (time as { at?: string } | undefined)?.at ?? (time as { start?: string } | undefined)?.start;

/** A date without an hour, as many map files have it: a day, or only its month or year. */
export interface DayOnly {
  text: string;
  /** Where that day, month or year begins, in UTC. */
  ms: number;
  unit: 'day' | 'month' | 'year';
}

export function dayOnly(time: unknown): DayOnly | undefined {
  // In XML a day can have a time zone. That is no hour either.
  const match = /^((?:-?\d{4}|[+-]\d{6})(-\d\d)?(-\d\d)?)(?:Z|[+-]\d\d:\d\d)?$/.exec(timeText(time) ?? '');
  if (!match) return undefined;
  const [, text = '', month, day] = match;
  const ms = instantMs(text);
  return Number.isNaN(ms) ? undefined : { text, ms, unit: day ? 'day' : month ? 'month' : 'year' };
}

/** Where that day, month or year is over, in UTC. */
export function dayEnd({ ms, unit }: Pick<DayOnly, 'ms' | 'unit'>): number {
  const end = new Date(ms);
  if (unit === 'year') end.setUTCFullYear(end.getUTCFullYear() + 1);
  else if (unit === 'month') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + 1);
  return end.getTime();
}

/** "May 1, 2024", "May 2024" or "2024". */
export function dayOnlyName({ ms, unit }: Pick<DayOnly, 'ms' | 'unit'>): string {
  const date = new Date(ms);
  const year = yearName(date.getUTCFullYear());
  if (unit === 'year') return year;
  const month = MONTHS[date.getUTCMonth()]!;
  return unit === 'month' ? `${month} ${year}` : `${month} ${date.getUTCDate()}, ${year}`;
}

/**
 * The hour in UTC that stands for a day without one. It is that same day, and light, in all of the
 * Americas, from the Azores to Iran, and from there to New Zealand. Only these three, and not the noon
 * of each place, so that the places of one day keep the order that they have in their file.
 */
const dayHour = (lon = 0): number => (lon < -33 ? 18 : lon < 60 ? 11 : 4);

/** Parse any time spec down to epoch ms (for sorting / clock math). A day without an hour also needs the longitude. */
export function resolveInstant(time: unknown, lon?: number): number {
  const text = timeText(time);
  if (!text) return Number.POSITIVE_INFINITY;
  const day = dayOnly(text);
  const ms = day ? day.ms + dayHour(lon) * HOUR : instantMs(text);
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/** When a scene takes place. */
export const sceneInstant = (scene: Pick<Scene, 'time' | 'camera'>): number =>
  resolveInstant(scene.time, normalizeCamera(scene.camera)?.location?.lon);

const placeOf = (item: Item) =>
  ('position' in item ? item.position : 'positions' in item ? item.positions[0] : undefined);

/** When an entity takes place. The points of a track have times of their own. */
export const itemInstant = (item: Item): number => resolveInstant(item.time, placeOf(item)?.lon);

const isInstant = (text: string | undefined): text is string => !!text && !dayOnly(text) && !Number.isNaN(instantMs(text));

/** Resolve a story's clock bounds. Uses `timeline` when present (accepting
 *  `stop` or legacy `end`); otherwise derives the window from scene + entity
 *  times so legacy Atlas stories that omit `timeline` still get a clock. */
export function timelineBounds(story: StoryT): { start: string; stop: string } {
  const { start, stop = story.timeline?.end ?? start } = story.timeline ?? {};
  const end = resolveInstant(stop);
  const times: number[] = [];
  /** What has no hour: where its day begins, and the instant that stands for it. */
  const days: { from: number; ms: number }[] = [];
  let lastDay = end;
  const add = (time: unknown, ms: number) => {
    const from = dayOnly(time)?.ms;
    if (from === undefined) { times.push(ms); return; }
    days.push({ from, ms });
    // A story that ends at midnight still has the day that begins there, when something is on it without an hour.
    if (ms > lastDay && from <= end) lastDay = ms;
  };
  for (const e of storyEntities(story)) {
    if (e.type === 'track') for (const s of e.path) times.push(instantMs(s.time));
    else if (e.time) add(e.time, itemInstant(e));
  }
  for (const sc of story.scenes) if (sc.time) add(sc.time, sceneInstant(sc));

  const finite = [resolveInstant(start), end, ...times, ...days.map(({ ms }) => ms)].filter((t) => Number.isFinite(t));
  if (!finite.length) {
    const made = [story.createdAt, story.updatedAt].find((at) => Number.isFinite(resolveInstant(at))) ?? new Date(0).toISOString();
    // Nothing on the map has a date, so this is only the light on it. That is better by day.
    const at = storyEntities(story).map(placeOf).find((place) => place) ??
      story.scenes.map((scene) => normalizeCamera(scene.camera)?.location).find((place) => place);
    const light = at ? new Date(Math.floor(resolveInstant(made) / DAY) * DAY + dayHour(at.lon) * HOUR).toISOString() : made;
    return { start: light, stop: light };
  }
  // A long track has more points than one call may have arguments, so no `Math.min(...finite)`.
  const bound = (text: string | undefined, pick: (a: number, b: number) => number): string => {
    const day = dayOnly(text);
    // A day, month or year that a story names holds all that happens on it, in every time zone.
    const near = day ? [
      resolveInstant(text),
      ...times.filter((t) => t >= day.ms - DAY / 2 && t <= dayEnd(day) + DAY / 2),
      ...days.filter(({ from }) => from >= day.ms && from < dayEnd(day)).map(({ ms }) => ms),
    ] : finite;
    return new Date(near.reduce((a, b) => pick(a, b))).toISOString();
  };
  const exact = (text: string): string => (WALL_TIME.test(text) ? new Date(instantMs(text)).toISOString() : text);
  const from = isInstant(start) ? exact(start) : bound(start, Math.min);
  const to = !isInstant(stop) ? bound(stop, Math.max) : lastDay > end ? new Date(lastDay).toISOString() : exact(stop);
  // Atlas itself composed clocks that end before they begin, from times with and without a time zone.
  if (story.timeline && instantMs(to) < instantMs(from)) return timelineBounds({ ...story, timeline: undefined });
  return { start: from, stop: to };
}

/** Collapse either camera form into one carrying `location`. */
export function normalizeCamera(c: unknown): Camera | undefined {
  if (!c || typeof c !== 'object') return undefined;
  const raw = c as Record<string, number | undefined> & { location?: { lat: number; lon: number; height?: number } };
  const location =
    raw.location ?? (raw.lon != null && raw.lat != null ? { lat: raw.lat, lon: raw.lon, height: raw.height } : undefined);
  if (!location) return undefined;
  return {
    location,
    heading: raw.heading,
    pitch: raw.pitch,
    roll: raw.roll,
    range: raw.range,
    durationMs: raw.durationMs,
  };
}

/** CI-Earth-2 `Scrapbook` → canonical `Story` (unvalidated object). */
export function fromScrapbook(sb: LegacyScrapbook): Record<string, unknown> {
  const clock = sb.timeline.clock ?? {};
  const scenes = (sb.scenes ?? []).map((sc): Record<string, unknown> => ({
    id: sc.id,
    title: sc.title,
    narrative: sc.caption,
    time: sc.time,
    camera: normalizeCamera(sc.camera),
    itemIds: sc.items,
    transition: sc.transition ? { kind: sc.transition.type, durationMs: sc.transition.durationMs } : undefined,
    layout: sc.layout,
    audioUrl: sc.audioUrl,
  }));
  return {
    schema: STORY_SCHEMA_ID,
    id: sb.id,
    title: sb.title,
    description: sb.description,
    author: sb.author,
    createdAt: sb.createdAt,
    updatedAt: sb.updatedAt,
    visibility: sb.visibility,
    cover: sb.cover,
    timeline: {
      start: sb.timeline.start,
      stop: sb.timeline.end,
      current: clock.currentTime,
      multiplier: clock.multiplier,
      loop: clock.loop,
    },
    view: sb.view
      ? { camera: normalizeCamera(sb.view.camera), basemap: sb.view.basemap, terrain: sb.view.terrain }
      : undefined,
    items: sb.items,
    scenes,
    // Spread to preserve any extra provenance keys (the model is passthrough on
    // both sides) — not just the four well-known ones.
    provenance: sb.source ? { ...sb.source } : undefined,
  };
}

/** Read a scene's narration regardless of legacy spelling (`narrative`/`caption`). */
export function sceneNarrative(scene: Scene): string | undefined {
  return scene.narrative ?? scene.caption;
}

/** Read a scene's highlighted entity ids regardless of legacy spelling. */
export function sceneHighlightIds(scene: Scene): string[] {
  return scene.itemIds ?? scene.items ?? scene.mediaIds ?? [];
}

/** The ids of all that the scenes show, in every spelling. */
export const shownIn = (scenes: readonly Scene[]): Set<string> =>
  new Set(scenes.flatMap(({ itemIds = [], items = [], mediaIds = [] }) => [...itemIds, ...items, ...mediaIds]));

/** The story with what its scenes show and only `from` has. On its own, its scenes would have no pictures without it. */
export function withPictures(story: Story, from: Story | null): Story {
  const ids = shownIn(story.scenes);
  const has = new Set([...story.items ?? [], ...story.media ?? []].map(({ id }) => id));
  const missing = <Thing extends { id: string }>(things: Thing[] = []) => things.filter(({ id }) => ids.has(id) && !has.has(id));
  const [items, media] = [missing(from?.items), missing(from?.media)];
  if (!items.length && !media.length) return story;
  return { ...story, items: [...story.items ?? [], ...items], media: [...story.media ?? [], ...media] };
}

// ---- layers ---------------------------------------------------------------

/**
 * A layer's presentation fields, resolved.
 *
 * `name`, `format`, `attribution`, `visible` and `order` are now real `Layer`
 * fields. Before they were, the only place to put them was the free-form
 * `style` bag, under a `style.atlas` sub-object. Documents written that way are
 * still valid (`style` is `Record<string, unknown>`, so nothing rejects them)
 * and must keep working, so this reader takes the real field first and falls
 * back to `style.atlas`.
 *
 * A malformed legacy blob is ignored rather than thrown on: this is a
 * best-effort read of documents nobody can go back and fix, and a story with an
 * unparseable credit should still load — it just loads without the credit,
 * which the caller can then notice.
 */
export interface ResolvedLayer {
  /** Human label for a layer list. Absent when the document never carried one. */
  name?: string;
  /** Wire format of `uri`, when the document states it. */
  format?: LayerFormatT;
  /** Required source credit, when the document carries one. */
  attribution?: LayerAttributionT;
  /** Drawn state — absent in the document means visible. */
  visible: boolean;
  /** Explicit draw order, low to high. Absent means "use array position". */
  order?: number;
}

/** The legacy `style.atlas` blob, if this layer has one. */
function atlasStyleExt(layer: Layer): Record<string, unknown> | undefined {
  const ext = layer.style?.atlas;
  return ext && typeof ext === 'object' && !Array.isArray(ext) ? (ext as Record<string, unknown>) : undefined;
}

/** Read a layer's presentation fields, real field first, `style.atlas` second. */
export function resolveLayer(layer: Layer): ResolvedLayer {
  const ext = atlasStyleExt(layer);

  const legacyName = typeof ext?.name === 'string' ? ext.name : undefined;
  const legacyVisible = typeof ext?.visible === 'boolean' ? ext.visible : undefined;
  const legacyOrder = typeof ext?.order === 'number' && Number.isFinite(ext.order) ? ext.order : undefined;

  // Reuse the canonical schemas for the two structured fields rather than
  // re-describing their shapes here — Zod stays the single source of truth even
  // on the back-compat path.
  const legacyFormat = ext ? LayerFormat.safeParse(ext.format) : undefined;
  const legacyAttribution = ext ? LayerAttribution.safeParse(ext.attribution) : undefined;

  return {
    name: layer.name ?? legacyName,
    format: layer.format ?? (legacyFormat?.success ? legacyFormat.data : undefined),
    attribution: layer.attribution ?? (legacyAttribution?.success ? legacyAttribution.data : undefined),
    visible: layer.visible ?? legacyVisible ?? true,
    order: layer.order ?? legacyOrder,
  };
}

/**
 * A story's layers in draw order, each paired with its resolved fields.
 *
 * Layers carrying an explicit `order` sort by it; layers without one hold their
 * array position. The sort is stable, so a document that states no orders at
 * all comes back exactly as authored.
 */
export function storyLayers(story: StoryT): { layer: Layer; resolved: ResolvedLayer }[] {
  return (story.layers ?? [])
    .map((layer, index) => ({ layer, resolved: resolveLayer(layer), index }))
    .sort((a, b) => (a.resolved.order ?? a.index) - (b.resolved.order ?? b.index) || a.index - b.index)
    .map(({ layer, resolved }) => ({ layer, resolved }));
}

/** Keep the two legacy visibility spellings in sync so consumers can read either. */
function reconcileVisibility(s: StoryT): void {
  const v = s.visibility ?? s.access?.visibility;
  if (!v) return;
  if (!s.visibility) s.visibility = v;
  if (!s.access) s.access = { visibility: v };
}

/** Detect the format, normalize, and validate. Throws on an invalid document. */
export function loadStory(doc: unknown): StoryT {
  const fmt = detectFormat(doc);
  let candidate: unknown;
  switch (fmt) {
    case 'scrapbook':
      candidate = fromScrapbook(doc as LegacyScrapbook);
      break;
    case 'canonical':
    case 'atlas':
      candidate = doc; // already canonical-compatible
      break;
    default:
      throw new Error('Unrecognized document: not a Companion Atlas Story or CI-Earth-2 Scrapbook');
  }
  const parsed = Story.safeParse(candidate);
  if (!parsed.success) {
    const msg = parsed.error.issues.map((i) => `${i.path.join('.') || '/'}: ${i.message}`).join('; ');
    throw new Error(`Invalid story (${fmt}): ${msg}`);
  }
  reconcileVisibility(parsed.data);
  return parsed.data;
}

/** Map an Atlas `MediaItem` to the renderable entity list (source + any
 *  reconstruction). Media without a location can't be placed and are skipped. */
export function mediaToEntities(m: MediaItem): Item[] {
  if (!m.location) return [];
  const time = m.capturedAt ? { at: m.capturedAt } : undefined;
  const source = m.sourceMemoryId ? { kind: 'ci-memory' as const, memoryId: m.sourceMemoryId } : undefined;
  const out: Item[] = [];

  if (m.kind === 'video') {
    out.push({ id: m.id, type: 'video', position: m.location, time, source, title: m.caption, description: m.description, media: { url: m.uri, posterUrl: m.thumbnailUri, thumbnailUrl: m.thumbnailUri } });
  } else if (m.kind === 'gaussian-splat') {
    out.push({ id: m.id, type: 'splat', position: m.location, time, source, tileset: m.derived3d?.uri ?? m.uri });
  } else if (m.kind === 'pointcloud') {
    out.push({ id: m.id, type: 'tileset', position: m.location, time, source, tileset: m.derived3d?.uri ?? m.uri });
  } else if (m.kind === 'model3d') {
    out.push({ id: m.id, type: 'model', position: m.location, time, source, gltf: m.derived3d?.uri ?? m.uri });
  } else if (m.kind === 'audio') {
    // Preserve the audio uri on the projected entity so a renderer can reach it.
    out.push({ id: m.id, type: 'marker', position: m.location, time, source, title: m.caption, description: m.uri });
  } else {
    // image | image-set | pano360 → photo. Its reconstruction (if any) is
    // emitted below as a distinct entity, so it is NOT attached inline here
    // (attaching it too would double-count in the CZML converter).
    out.push({ id: m.id, type: 'photo', position: m.location, time, source, title: m.caption, description: m.description, heading: m.heading, media: { url: m.uri, thumbnailUrl: m.thumbnailUri } });
  }

  // A reconstruction attached to a 2D capture (photo/video) becomes its own
  // renderable tileset/splat entity.
  if (m.derived3d && (m.kind === 'image' || m.kind === 'image-set' || m.kind === 'pano360' || m.kind === 'video')) {
    const type = m.derived3d.kind === 'gaussian-splat' ? 'splat' : 'tileset';
    out.push({ id: `${m.id}#derived`, type, position: m.location, time, tileset: m.derived3d.uri } as Item);
  }
  return out;
}

/** The full renderable entity list: typed `items` plus any `media` projected
 *  into entities. This is what the CZML converter and the globe renderers read. */
export function storyEntities(story: StoryT): Item[] {
  const fromItems = story.items ?? [];
  const fromMedia = (story.media ?? []).flatMap(mediaToEntities);
  return [...fromItems, ...fromMedia];
}
