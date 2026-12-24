import { dayEnd, dayOnly, instantMs, type Layer } from '@companion-atlas/story';
import { randomId } from '../model/randomId.js';

/**
 * The layer model — what Atlas can draw on top of the globe, and in what order.
 *
 * Why this exists at all: the viewer shipped with five hardcoded basemaps and
 * three booleans. That answers "what does the ground look like", which is a
 * basemap question, not a layer question. A Google-Earth-class atlas has to let
 * a user *bring their own data* — a WMTS of last week's fires, a GeoJSON of a
 * hike, a photogrammetry tileset of one building — stack it, dim it, reorder it
 * and take it away again.
 *
 * ## Relationship to `@companion-atlas/story`
 *
 * The canonical schema already has a `Layer`, and a Story can carry an array of
 * them. That is the interchange shape and this model does **not** compete with
 * it: see `story.ts` for the round-trip.
 *
 * The five fields that used to have no home in the schema — a human name, the
 * visible flag, the stack position, the attribution a licence obliges, and
 * *which* raster/vector protocol the `uri` speaks (the schema's `imagery` covers
 * XYZ, TMS, WMTS and WMS, which need four different Cesium providers and are not
 * interchangeable) — are now real top-level schema fields, so `story.ts` writes
 * them there and any other tool can read them. `AtlasLayer` is still a superset:
 * `options` (per-provider fetch settings) and `catalogId` have no schema field
 * and travel in `style.atlas`, where a `Story` round-trip preserves them (Zod
 * strips unknown *top-level* keys; `style` is a `z.record(z.unknown())` bag, so
 * it survives). Nothing here is a class or holds a Cesium object: the model
 * stays plain JSON so it can go into localStorage and into a Story unchanged.
 */

/** Kinds the canonical schema knows. Aliased so a schema change breaks the
 *  mapping below at compile time rather than silently at runtime. */
export type StoryLayerKind = Layer['kind'];

/**
 * The wire protocol a layer's URL speaks.
 *
 * This is finer-grained than the schema's `kind` on purpose. "imagery" is not
 * enough to fetch a tile: an XYZ template, a RESTful WMTS template and a WMS
 * GetMap endpoint are three different request shapes served by three different
 * Cesium providers, and guessing wrong produces the exact failure mode
 * `basemaps.ts` documents — well-formed requests that address tiles which do
 * not exist, a blank globe, and nothing logged to explain it.
 */
export type LayerFormat =
  // Raster
  | 'xyz'
  | 'tms'
  | 'wmts'
  | 'wms'
  // Vector
  | 'geojson'
  | 'kml'
  | 'czml'
  // 3D
  | '3d-tiles'
  | 'gaussian-splat'
  // Terrain
  | 'quantized-mesh';

/** How the layer switcher groups formats for a human. */
export type LayerCategory = 'raster' | 'vector' | '3d' | 'terrain';

export interface LayerFormatMeta {
  category: LayerCategory;
  /** The canonical schema kind this format serialises as. */
  kind: StoryLayerKind;
  label: string;
  /** Shown under the label in the picker, and in "what to try" error text. */
  hint: string;
}

/**
 * Format → everything the rest of the app needs to know about it.
 *
 * Note the lossy edges, which are deliberate and are documented rather than
 * worked around:
 *  - KML and CZML both serialise as the schema's `geojson` kind, because the
 *    schema has no vector kind for them. The exact format is written to the
 *    schema's own `Layer.format`, so the round-trip is lossless for *any*
 *    reader, not just for us.
 *  - `gaussian-splat` is a distinct schema kind but reaches Cesium the same way
 *    a 3D Tiles tileset does (see `czml.ts`, which returns both as `tilesets`).
 *    Keeping it separate preserves the story's own vocabulary.
 */
export const FORMAT_META: Record<LayerFormat, LayerFormatMeta> = {
  xyz: { category: 'raster', kind: 'imagery', label: 'XYZ tiles', hint: 'Slippy-map template with {z}/{x}/{y}' },
  tms: { category: 'raster', kind: 'imagery', label: 'TMS tiles', hint: 'Like XYZ, but the Y axis is flipped' },
  wmts: { category: 'raster', kind: 'imagery', label: 'WMTS', hint: 'OGC tiled imagery ({TileMatrix}/{TileRow}/{TileCol})' },
  wms: { category: 'raster', kind: 'imagery', label: 'WMS', hint: 'OGC GetMap, rendered per request, not tiled' },
  geojson: { category: 'vector', kind: 'geojson', label: 'GeoJSON', hint: 'Points, lines and polygons' },
  kml: { category: 'vector', kind: 'geojson', label: 'KML', hint: 'Google Earth vector + ground overlays' },
  czml: { category: 'vector', kind: 'geojson', label: 'CZML', hint: 'Entities that change over time' },
  '3d-tiles': { category: '3d', kind: '3d-tiles', label: '3D Tiles', hint: 'tileset.json: photogrammetry, BIM, point clouds' },
  'gaussian-splat': { category: '3d', kind: 'gaussian-splat', label: 'Gaussian splat', hint: 'Splat reconstruction packaged as 3D Tiles' },
  'quantized-mesh': { category: 'terrain', kind: 'terrain', label: 'Terrain', hint: 'Quantized-mesh layer.json with real elevation' },
};

/** Every format, in the order the UI offers them. */
export const LAYER_FORMATS = Object.keys(FORMAT_META) as LayerFormat[];

export const isLayerFormat = (v: unknown): v is LayerFormat =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(FORMAT_META, v);

export const layerKind = (format: LayerFormat): StoryLayerKind => FORMAT_META[format].kind;
export const layerCategory = (format: LayerFormat): LayerCategory => FORMAT_META[format].category;

/**
 * Who the data belongs to.
 *
 * Not optional in spirit, even though the field is: almost every open source in
 * the catalog carries an attribution *obligation* (ODbL, CC BY-SA, the OSM tile
 * usage policy), and `basemaps.ts` already treats the credit as part of the
 * source rather than as decoration. Carrying it on the layer means the scene
 * adapter can hand it to `Cesium.Credit` and the panel can show it, so a layer
 * cannot be drawn without its credit existing somewhere.
 */
export interface LayerAttribution {
  /** The credit line, exactly as the terms require it to read. */
  text: string;
  /** Short licence name, e.g. 'ODbL 1.0', 'CC BY-NC-SA 4.0', 'Public domain'. */
  licence?: string;
  /** Where the terms live, so the panel can link out to them. */
  url?: string;
  /** The credit stands on the map itself, as nearly every licence asks. `false`
   *  keeps it behind the "Data attribution" link only. */
  onScreen?: boolean;
}

/**
 * When this layer is true.
 *
 * Atlas is 4D: the clock is the point, not a decoration. A layer of 2019 fire
 * perimeters is a lie over a 2024 camera time, so a layer says which slice of
 * the timeline it applies to and the scene hides it outside that. Shape mirrors
 * the schema's `Layer.availability` (`stop` is the canonical field name; `end`
 * is accepted on the way in because older Atlas stories wrote that instead).
 */
export interface LayerAvailability {
  /** ISO 8601. Inclusive. */
  start: string;
  /** ISO 8601. Inclusive. Absent = open-ended (still true today). */
  stop?: string;
}

/**
 * Everything a provider needs beyond the URL.
 *
 * Flat and optional rather than a discriminated union per format: this object
 * goes into localStorage and into a Story, where a hand-edited or older copy
 * will have fields that do not belong to its format. A flat bag degrades to
 * "ignored" instead of "fails to parse".
 */
export interface LayerOptions {
  /**
   * Which pyramid the tiles are indexed against. Defaults to `web-mercator`
   * for XYZ/TMS/WMTS because that is what virtually every slippy source serves
   * — and getting it wrong is the silent-blank-globe bug `basemaps.ts` calls
   * out, so the default matches reality rather than Cesium's (geographic).
   */
  tilingScheme?: 'web-mercator' | 'geographic';
  /** The layer shows from about this level on. */
  minimumLevel?: number;
  /** Past this, Cesium stops refining instead of requesting 404s. */
  maximumLevel?: number;
  tileWidth?: number;
  tileHeight?: number;
  /** Characters or names substituted into a `{s}` placeholder. */
  subdomains?: string;
  /** MIME type of the tiles/images, e.g. `image/jpeg`. */
  mimeType?: string;
  /** WMTS: layer identifier, style and tile matrix set. */
  wmtsLayer?: string;
  wmtsStyle?: string;
  tileMatrixSet?: string;
  /** WMS: comma-separated layer and style names. */
  wmsLayers?: string;
  wmsStyles?: string;
  /** WMS/overlay rasters: ask the server for transparency. */
  transparent?: boolean;
  /**
   * Static WMTS dimensions substituted into the template — `{Time}` for NASA
   * GIBS, for example. Cesium's WMTS provider takes these verbatim.
   */
  dimensions?: Record<string, string>;
  /**
   * When true, the `Time` dimension follows the story clock (quantised to the
   * day, because GIBS publishes daily granules and re-creating the provider on
   * every clock tick would thrash the tile cache).
   */
  followsClock?: boolean;
  /** Vector: stroke/fill colour hint, any CSS colour. */
  colour?: string;
  /** Vector: drape geometry on terrain rather than floating it at height 0. */
  clampToGround?: boolean;
}

/** One thing drawn on the globe. Plain JSON — no Cesium objects, ever. */
export interface AtlasLayer {
  id: string;
  /** What a human calls it. Never derived at render time; users rename layers. */
  name: string;
  format: LayerFormat;
  /** Source URL — a tile template, a service endpoint, or a document. */
  url: string;
  visible: boolean;
  /** 0..1. Applied as `ImageryLayer.alpha`, a tile style, or entity alpha. */
  opacity: number;
  /** Draw order: ascending, so the highest number is nearest the viewer. */
  order: number;
  attribution?: LayerAttribution;
  availability?: LayerAvailability;
  options?: LayerOptions;
  /** Set when the layer came from the built-in catalog, so it can be re-found. */
  catalogId?: string;
  /**
   * Provenance: the id of the story this layer was *adopted from*, rather than
   * added by the user.
   *
   * Without this the stack cannot answer the one question everything downstream
   * needs — "is this row the user's, or does it belong to the document that is
   * open?" — and three things went wrong at once. A visited story's layers were
   * written into the user's account-scoped localStorage bucket and stayed there
   * for ever, so opening one shared story permanently grafted its sources onto
   * a stack that is supposed to be the user's own working set. Removing one made
   * it reappear, because the renderer's anti-double-mount filter treated "in the
   * stack" as "the stack owns it" and un-claimed the tileset the moment the row
   * went away. And nothing could tell an author's layer from a borrowed one when
   * deciding what a save should carry.
   *
   * Absent means "the user added this" — by URL, from the catalog, or by
   * dropping a file — and only those are persisted (`useLayers`). Adopted layers
   * are re-read from the story every time it opens, which is where they live.
   */
  fromStoryId?: string;
  /**
   * Set when the user typed or picked this layer themselves. Only such a layer
   * is given the camera, so that a KML link in it can follow the view; one that
   * arrived in a file or a story is just drawn. Never read from a story.
   */
  addedByUser?: true;
}

/** True when the layer belongs to the open story rather than to the user. See
 *  `AtlasLayer.fromStoryId` for why the distinction has to exist. */
export const isStoryLayer = (l: Pick<AtlasLayer, 'fromStoryId'>): boolean => l.fromStoryId != null;

/** The complement of `isStoryLayer`: the rows that are the user's to keep. */
export const isUserLayer = (l: Pick<AtlasLayer, 'fromStoryId'>): boolean => l.fromStoryId == null;

/**
 * The source URLs the layer stack has taken responsibility for.
 *
 * The Cesium renderer draws a story's `3d-tiles`/`gaussian-splat` layers from
 * the CZML path *and* the stack draws the same ones, so one side has to stand
 * down or every such tileset is mounted twice — two coincident surfaces
 * z-fighting, two sets of tile requests, two copies in memory. The stack wins,
 * because it is the one the user can operate.
 *
 * "Responsibility" is deliberately wider than "currently in the stack", and that
 * is the whole point of this function existing rather than the renderer doing
 * `new Set(layers.map(l => l.url))`. A removed story layer is in neither set: the
 * stack is not drawing it and the CZML path must not start. Deriving the claim
 * from the live stack alone made Remove impossible for exactly those two kinds —
 * the row vanished, the URL was un-claimed in the same commit, the tileset came
 * straight back, and it was now on the globe with no panel row, no visibility
 * toggle and no opacity control. Matched on URL rather than id because the layer
 * model regenerates ids on the way in and the CZML side never sees them.
 */
export function claimedSourceUrls(
  layers: readonly AtlasLayer[],
  dismissed: Iterable<string> = [],
): ReadonlySet<string> {
  return new Set([...layers.map((l) => l.url), ...dismissed]);
}

export const DEFAULT_OPACITY = 1;

/** Clamp into 0..1, tolerating strings and NaN from hand-edited storage. */
export function clampOpacity(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return DEFAULT_OPACITY;
  return Math.min(1, Math.max(0, n));
}

/**
 * A stable, readable id.
 *
 * Readable because these ids end up in a Story document and in localStorage,
 * where `hillshade-3f9a2c01` tells you what broke and `l_17` does not. Suffixed
 * because two layers may legitimately share a name (two dates of the same
 * source) and ids must not collide.
 */
export function makeLayerId(name: string): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return randomId(`${slug || 'layer'}-`);
}

// ---- ordering --------------------------------------------------------------

/**
 * Draw order: bottom first.
 *
 * Ties break on id rather than on array position so the result is a total
 * order — two layers that both claim `order: 3` (a hand-edited store, or two
 * catalog adds racing in one render) must not swap places on every re-render,
 * which would make the imagery stack flicker.
 */
export function sortLayers(layers: readonly AtlasLayer[]): AtlasLayer[] {
  return [...layers].sort((a, b) => (a.order - b.order) || a.id.localeCompare(b.id));
}

/**
 * The order the *panel* lists them in: topmost first.
 *
 * Every layer UI people already know — Photoshop, QGIS, Google Earth — puts the
 * layer drawn on top at the top of the list, so "move up" means "in front".
 */
export function stackTopFirst(layers: readonly AtlasLayer[]): AtlasLayer[] {
  return sortLayers(layers).reverse();
}

/** Re-index to a dense 0..n-1 draw order. Run after every mutation so the
 *  numbers never drift into sparse or duplicate values that a hand-edited
 *  store, or a removal, would otherwise leave behind. */
export function normaliseOrder(layers: readonly AtlasLayer[]): AtlasLayer[] {
  return sortLayers(layers).map((l, i) => (l.order === i ? l : { ...l, order: i }));
}

/**
 * Add a layer on top of the stack.
 *
 * Deduplicates on (format, url): adding the same tileset or tile template twice
 * does not make it twice as visible, it makes two identical draws fight over
 * the same pixels — `czml.ts` deduplicates tilesets by URL for exactly this
 * reason. A repeat add raises the existing layer to the top and makes it
 * visible instead, which is what "add it again" actually means.
 */
export function appendLayer(layers: readonly AtlasLayer[], layer: AtlasLayer): AtlasLayer[] {
  const existing = layers.find((l) => l.url === layer.url && l.format === layer.format);
  if (existing) {
    const marked = layer.addedByUser ? layers.map((l) => (l === existing ? { ...l, addedByUser: true as const } : l)) : layers;
    return raiseToTop(setLayerVisible(marked, existing.id, true), existing.id);
  }
  const top = layers.reduce((m, l) => Math.max(m, l.order), -1);
  return normaliseOrder([...layers, { ...layer, order: top + 1 }]);
}

/**
 * Add a layer a story brought with it.
 *
 * Same dedupe rule as `appendLayer` — the same source twice is two draws
 * fighting over the same pixels, not twice the visibility — but with one extra
 * step that `appendLayer` must not do for a hand-typed URL: **the matched row
 * takes over the story's id.**
 *
 * That single line is what stops a story exporting the same `uri` twice. The
 * outbound merge (`withStoryLayers`) pairs a stack row to a story layer by id.
 * If the user had already added `https://…/tileset.json` by hand, dedupe keeps
 * *their* row and the story's id is nowhere in the stack, so on save the story's
 * own entry matches nothing, the user's copy appends after it, and the written
 * document holds two layers pointing at one URL. `czml.ts` happens to
 * deduplicate tilesets by URL so 3D content survives that, but a duplicated
 * imagery or GeoJSON layer is drawn twice by Atlas's own reader and by any
 * foreign tool. Adopting the id makes the pairing succeed and the story layer is
 * replaced in place instead — its position in the array, and therefore the diff
 * of a re-saved document, stays stable.
 *
 * The user's row keeps everything else it has: its place in the stack, whether it
 * is switched on, and the fact that it is *theirs*: a source the user added and a
 * story later mentions is still the user's to keep, so no `fromStoryId` is stamped
 * on it here.
 */
export function adoptStoryLayer(layers: readonly AtlasLayer[], incoming: AtlasLayer): AtlasLayer[] {
  const existing = layers.find((l) => l.url === incoming.url && l.format === incoming.format);
  if (!existing) return appendLayer(layers, incoming);

  // Only take the id when it is genuinely free. Two rows sharing an id would
  // collide as React keys and every edit would hit both — strictly worse than
  // the duplicate-on-export this is trying to avoid.
  if (layers.some((l) => l.id === incoming.id)) return layers as AtlasLayer[];
  return layers.map((l) => (l === existing ? { ...l, id: incoming.id } : l));
}

export function removeLayer(layers: readonly AtlasLayer[], id: string): AtlasLayer[] {
  return normaliseOrder(layers.filter((l) => l.id !== id));
}

/**
 * Move a layer one step through the stack.
 *
 * `+1` is towards the viewer ("up" in the panel). Implemented as a swap with
 * the neighbour in draw order rather than as arithmetic on `order`, so it stays
 * correct when the orders are sparse and cannot produce a collision.
 */
export function moveLayer(layers: readonly AtlasLayer[], id: string, delta: 1 | -1): AtlasLayer[] {
  const sorted = normaliseOrder(layers);
  const i = sorted.findIndex((l) => l.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= sorted.length) return sorted; // already at the end of the stack
  const swapped = [...sorted];
  swapped[i] = { ...sorted[j], order: i };
  swapped[j] = { ...sorted[i], order: j };
  return swapped;
}

export const raiseLayer = (layers: readonly AtlasLayer[], id: string) => moveLayer(layers, id, 1);
export const lowerLayer = (layers: readonly AtlasLayer[], id: string) => moveLayer(layers, id, -1);

/** Put a layer at the front of the stack in one move (used by re-adds). */
export function raiseToTop(layers: readonly AtlasLayer[], id: string): AtlasLayer[] {
  const top = layers.reduce((m, l) => Math.max(m, l.order), -1);
  return normaliseOrder(layers.map((l) => (l.id === id ? { ...l, order: top + 1 } : l)));
}

/** Move a layer to an explicit position in the *panel's* top-first list. This is
 *  what a drag-and-drop reorder lands on; the arrow buttons use `moveLayer`. */
export function moveLayerToIndex(layers: readonly AtlasLayer[], id: string, topFirstIndex: number): AtlasLayer[] {
  const list = stackTopFirst(layers);
  const from = list.findIndex((l) => l.id === id);
  if (from < 0) return normaliseOrder(layers);
  const to = Math.min(list.length - 1, Math.max(0, topFirstIndex));
  if (from === to) return normaliseOrder(layers);
  const [moved] = list.splice(from, 1);
  list.splice(to, 0, moved);
  // `list` is top-first; draw order is the reverse of it.
  return list.reverse().map((l, i) => ({ ...l, order: i }));
}

// ---- per-layer edits -------------------------------------------------------

const patch = (layers: readonly AtlasLayer[], id: string, fn: (l: AtlasLayer) => AtlasLayer): AtlasLayer[] =>
  layers.map((l) => (l.id === id ? fn(l) : l));

export const setLayerVisible = (layers: readonly AtlasLayer[], id: string, visible: boolean) =>
  patch(layers, id, (l) => ({ ...l, visible }));

export const toggleLayer = (layers: readonly AtlasLayer[], id: string) =>
  patch(layers, id, (l) => ({ ...l, visible: !l.visible }));

export const setLayerOpacity = (layers: readonly AtlasLayer[], id: string, opacity: number) =>
  patch(layers, id, (l) => ({ ...l, opacity: clampOpacity(opacity) }));

export const renameLayer = (layers: readonly AtlasLayer[], id: string, name: string) =>
  patch(layers, id, (l) => ({ ...l, name: name.trim() || l.name }));

// ---- time availability -----------------------------------------------------

/**
 * Parse an ISO instant, tolerating rubbish.
 *
 * Returns `null` rather than `NaN` so callers cannot accidentally compare
 * against a NaN and get `false` for every branch — an unparseable bound must
 * mean "unbounded", not "never visible". A layer that silently stops drawing
 * because someone typed `2019-13-01` is the worst possible failure here: there
 * is nothing on screen to ask a question about.
 */
export function parseInstant(iso: string | undefined): number | null {
  if (!iso) return null;
  const t = instantMs(iso);
  return Number.isFinite(t) ? t : null;
}

/** An instant on the sun's clock at a longitude, in milliseconds that read as UTC. */
export function sunTime(ms: number, lon = 0): number {
  const turn = lon / 360;
  // Only the part of a turn counts: a story may write 181 for -179, or anything at all.
  return ms + (Math.round((turn - Math.round(turn)) * 86_400_000) || 0);
}

/**
 * The day of a daily satellite picture, `YYYY-MM-DD`, for an instant at a longitude.
 *
 * NASA dates a picture by the sun over the place, not by UTC. June 10 shows New Zealand as it was at
 * 22:00 UTC on June 9, and Samoa as it was at 0:20 UTC on June 11.
 *
 * A story may name any time. Past the end of the calendar there is no day, where `toISOString` throws.
 */
export const dayAt = (ms: number, lon?: number): string => (new Date(sunTime(ms, lon)).toJSON() ?? '').slice(0, 10);

/** Where a window begins, or where it is over. A day, month or year without an hour belongs to it in full. */
function edgeOf(text: string | undefined, over: boolean): number | null {
  const day = dayOnly(text);
  return day ? (over ? dayEnd(day) - 1 : day.ms) : parseInstant(text);
}

/** Is this layer true at `atMs`? No availability window = always true. A layer of daily pictures has
 *  one for the whole of its first and last day, and a day without an hour is one, counted where the story is. */
export function isAvailableAt(
  layer: Pick<AtlasLayer, 'availability' | 'options'>, atMs: number | null | undefined, lon?: number,
): boolean {
  const a = layer.availability;
  if (!a || atMs == null || !Number.isFinite(atMs)) return true;
  const start = edgeOf(a.start, false);
  const stop = edgeOf(a.stop, true);
  if (layer.options?.followsClock) {
    const day = dayAt(atMs, lon);
    return (start == null || day >= dayAt(start)) && (stop == null || day <= dayAt(stop));
  }
  const clock = (edge: string | undefined) => (dayOnly(edge) ? sunTime(atMs, lon) : atMs);
  return (start == null || clock(a.start) >= start) && (stop == null || clock(a.stop) <= stop);
}

/** The layers a user has switched on that the current clock time excludes. The
 *  panel surfaces these: a layer that is "on" but drawing nothing needs to say
 *  why, or it reads as broken. */
export function layersOutsideWindow(
  layers: readonly AtlasLayer[], atMs: number | null | undefined, lon?: number,
): AtlasLayer[] {
  return layers.filter((l) => !isAvailableAt(l, atMs, lon));
}

/** What the scene should actually draw right now. */
export function visibleLayersAt(
  layers: readonly AtlasLayer[], atMs: number | null | undefined, lon?: number,
): AtlasLayer[] {
  return sortLayers(layers).filter((l) => l.visible && isAvailableAt(l, atMs, lon));
}

/** Human summary of an availability window, for the panel's badge. */
export function describeAvailability(a: LayerAvailability | undefined): string | null {
  if (!a) return null;
  const day = (iso: string | undefined) => (iso ? iso.slice(0, 10) : null);
  const from = day(a.start);
  const to = day(a.stop);
  if (from && to) return `${from} → ${to}`;
  if (from) return `from ${from}`;
  return null;
}

// ---- search ----------------------------------------------------------------

/**
 * Case- and accent-insensitive haystack.
 *
 * NFD + strip combining marks so "Sentinel-2 São Paulo" is found by typing
 * "sao" — a search that only matches exact diacritics is a search people stop
 * using.
 */
export const foldForSearch = (s: string): string =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Every string worth matching a query against, for one layer. */
function haystack(l: Pick<AtlasLayer, 'name' | 'format' | 'url' | 'attribution'>): string {
  const meta = FORMAT_META[l.format];
  let host = '';
  try { host = new URL(l.url).hostname; } catch { /* a template URL may not parse; the raw url is in the haystack anyway */ }
  return foldForSearch([l.name, meta.label, meta.category, l.attribution?.text ?? '', host, l.url].join(' '));
}

/** Does this layer match a free-text query? All whitespace-separated terms must
 *  match, so "nasa true" narrows rather than widens. */
export function matchesQuery(l: Pick<AtlasLayer, 'name' | 'format' | 'url' | 'attribution'>, query: string): boolean {
  const terms = foldForSearch(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const hay = haystack(l);
  return terms.every((t) => hay.includes(t));
}

/** Filter a stack by free text, keeping panel (top-first) order. */
export function searchLayers(layers: readonly AtlasLayer[], query: string): AtlasLayer[] {
  return stackTopFirst(layers).filter((l) => matchesQuery(l, query));
}
