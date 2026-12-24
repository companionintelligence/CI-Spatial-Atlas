/**
 * Canonical `Story` → CZML converter (ported and generalized from CI-Earth-2's
 * `packages/scrapbook/src/czml.ts`).
 *
 * CZML is CesiumJS's native time-dynamic format, so this gives the Cesium viewer
 * a real 4D timeline (clock + per-entity `availability`) for free — closing the
 * "4D isn't actually wired" gap that both prior builds had.
 *
 * Gaussian splats and 3D Tiles are NOT expressible in CZML; they are returned
 * separately in `tilesets` for the viewer to add as `Cesium3DTileset`s.
 */
import type { GeoPath, GeoPoint, Item, Story, TimeSpec, TrackSample } from './schema.js';
import { fartherThan, halfway, heightOf, liesOnGround, metresBetween, simplified, splitLongLegs, standsOnGround } from './ground.js';
import { dayOnly, instantMs, storyEntities, timelineBounds } from './normalize.js';

export interface CzmlPacket {
  id: string;
  name?: string;
  description?: string;
  availability?: string;
  position?: unknown;
  point?: unknown;
  billboard?: unknown;
  label?: unknown;
  polyline?: unknown;
  polygon?: unknown;
  model?: unknown;
  [k: string]: unknown;
}

export interface TilesetRef {
  id: string;
  url: string;
  kind: '3d-tiles' | 'gaussian-splat';
  position?: { lon: number; lat: number; height?: number };
  availability?: string;
}

export interface CzmlResult {
  /** CZML document array (first packet is the `document`/clock packet). */
  czml: CzmlPacket[];
  /** 3D Tiles / splat tilesets to add to the scene outside CZML. */
  tilesets: TilesetRef[];
}

/**
 * A time as Cesium reads it, or '' where there is none. It reads the years 0000 to 9999, and any other text would
 * stop the whole map. The year 1 or 9999 is what programs write where they know no date.
 */
function iso(d: string | undefined): string {
  const ms = d ? instantMs(d) : NaN;
  const text = Number.isNaN(ms) ? '' : new Date(ms).toISOString();
  return /^\d/.test(text) ? text : '';
}

/** What has no time is always there. */
const between = (start: string, stop: string): string | undefined => (start && stop ? `${start}/${stop}` : undefined);

/** Cesium's billboard can only load real (http/data) images. A non-loadable URI
 *  (e.g. `ci-memory://…` before it's resolved) must NOT be set as a billboard
 *  image — Cesium's fetchImage rejects the scheme and logs a console error. */
const isLoadableImage = (u: string | undefined): u is string => !!u && /^(https?:|data:|blob:)/i.test(u);

/** A description is words in a story, and HTML in CZML. */
const asHtml = (words: string): string =>
  words.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** When a span is over. A last day, month or year without an hour belongs to it. */
function endOf(text: string | undefined): string {
  const last = dayOnly(text);
  if (!last) return iso(text);
  const end = new Date(last.ms);
  if (last.unit === 'year') end.setUTCFullYear(end.getUTCFullYear() + 1);
  else if (last.unit === 'month') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + 1);
  return iso(end.toISOString());
}

/** A TimeSpec → CZML availability interval. What has no time is always there. */
function availability(time: TimeSpec | undefined, docInterval: string | undefined): string | undefined {
  const span: Exclude<TimeSpec, string> = typeof time === 'string' ? { at: time } : time ?? {};
  const start = iso(span.at ?? span.start);
  if (!start || !docInterval) return undefined;
  const end = span.at ? undefined : endOf(span.end ?? span.stop);
  // With an end that is not after its start it would never be seen.
  return between(start, end && end > start ? end : docInterval.split('/')[1]!);
}

/** A journey should take roughly this long to play back, whatever its real span:
 *  a fixed multiplier blows a 70-minute trip past in seconds and makes a decade
 *  crawl. Authored `timeline.multiplier` still wins. */
const PLAYBACK_SECONDS = 45;

function pacedMultiplier(startIso: string, stopIso: string): number {
  const spanSec = (Date.parse(stopIso) - Date.parse(startIso)) / 1000;
  if (!Number.isFinite(spanSec) || spanSec <= 0) return 1;
  return Math.max(1, spanSec / PLAYBACK_SECONDS);
}

/** How many pieces all tracks together are lit up in as time passes, and the most for one of them. */
const TRACK_PIECES = 1_200;
const PIECES_PER_TRACK = 80;
/**
 * The most points of all tracks, of all lines and of all outlines. A ride has thousands, and each takes
 * 8 KB to draw on the ground. In the air it is a third of that.
 */
const TRACK_POINTS = 30_000;
const LINE_POINTS = 50_000;
/**
 * The most outlines that are drawn as lines. For all the houses of a town they would take hundreds of megabytes.
 * Cesium's own is only a hairline, and only there for an area without a fill.
 */
const OUTLINES = 5_000;
/** The most pieces of all outlines on the ground, where Cesium cuts a line every ten kilometres. More are drawn at sea level. */
const OUTLINE_PIECES = 10_000;

export function storyToCzml(story: Story): CzmlResult {
  const bounds = timelineBounds(story);
  const docInterval = between(iso(bounds.start), iso(bounds.stop));

  // NOTE: Cesium copies this document clock onto the viewer *every time* the
  // data source loads (trackDataSourceClock), so the pacing and range have to
  // live here. Patching `viewer.clock` after mount silently reverts on the next
  // story swap — which is what made curated journeys loop forever at 600x.
  const documentPacket: CzmlPacket = {
    id: 'document',
    name: story.title,
    version: '1.0',
    ...(docInterval ? { clock: {
      interval: docInterval,
      currentTime: iso(story.timeline?.current) || iso(bounds.start),
      multiplier: story.timeline?.multiplier ?? pacedMultiplier(bounds.start, bounds.stop),
      // Play the journey once and stop; only loop when the story asks to.
      range: story.timeline?.loop === true ? 'LOOP_STOP' : 'CLAMPED',
      step: 'SYSTEM_CLOCK_MULTIPLIER',
    } } : {}),
  };

  const czml: CzmlPacket[] = [documentPacket];
  const tilesets: TilesetRef[] = [];
  const entities = storyEntities(story);
  const recordings = recordingsOf(entities.filter((item) => item.type === 'track'));
  const lines = entities.filter((item) => item.type === 'line');
  const drawn = withFewPoints(lines.map((line) => line.positions), LINE_POINTS);
  const ways = new Map<Item, GeoPoint[]>(lines.map((line, i) => [line, drawn[i]!]));
  const areas = entities.filter((item) => item.type === 'polygon');
  const outlines = areas.reduce((n, { holes }) => n + 1 + (holes?.length ?? 0), 0) > OUTLINES ? undefined : outlinesOf(areas);

  for (const item of entities) {
    switch (item.type) {
      case 'photo':
      case 'video': {
        const pos = item.position;
        const img = item.type === 'photo' ? item.media.thumbnailUrl ?? item.media.url : item.media.posterUrl ?? item.media.thumbnailUrl;
        czml.push({
          id: item.id,
          name: item.title ?? item.id,
          description: mediaCardHtml(item),
          availability: availability(item.time, docInterval),
          position: { cartographicDegrees: flatDegrees([pos]) },
          // A billboard needs a *loadable* image; otherwise place a point so an
          // unresolved URI (ci-memory://…) doesn't trigger a fetch error.
          ...(isLoadableImage(img)
            ? { billboard: { image: img, scale: 0.5, verticalOrigin: 'BOTTOM', ...standing(pos) } }
            : { point: { pixelSize: 10, color: cssToRgba('#39c0ff'), ...standing(pos) } }),
        });
        // Either a photo or a video may carry a linked reconstruction.
        if (item.derived3d) {
          tilesets.push({
            id: `${item.id}#derived`,
            url: item.derived3d.uri,
            kind: item.derived3d.kind === 'gaussian-splat' ? 'gaussian-splat' : '3d-tiles',
            position: pos,
            availability: availability(item.time, docInterval),
          });
        }
        break;
      }
      case 'marker': {
        czml.push({
          id: item.id,
          name: item.title ?? item.id,
          description: item.description && asHtml(item.description),
          availability: availability(item.time, docInterval),
          position: { cartographicDegrees: flatDegrees([item.position]) },
          point: { pixelSize: 12, color: cssToRgba(item.color ?? '#ff4444'), ...standing(item.position) },
        });
        break;
      }
      case 'note': {
        czml.push({
          id: item.id,
          name: item.title ?? item.id,
          availability: availability(item.time, docInterval),
          position: { cartographicDegrees: flatDegrees([item.position]) },
          label: { text: item.text, font: '14px sans-serif', showBackground: true, ...standing(item.position) },
        });
        break;
      }
      case 'track': {
        const { path, onGround, pieces } = recordings.get(item)!;
        const first = iso(path[0]!.time);
        // A single-sample track has no span — extend availability to the doc stop
        // so the entity stays visible instead of flashing for zero seconds.
        const last = path.length > 1 ? iso(path[path.length - 1]!.time) : iso(bounds.stop);
        const color = item.color ?? '#39c0ff';
        const ride = between(first, last);
        if (ride) czml.push({
          id: item.id,
          name: item.title ?? item.id,
          availability: ride,
          position: { epoch: first, cartographicDegrees: relativeSamples(path, onGround) },
          point: {
            pixelSize: 9, color: cssToRgba(color), outlineColor: cssToRgba('#ffffff'), outlineWidth: 2,
            ...(onGround ? { heightReference: 'CLAMP_TO_GROUND' } : {}),
          },
        });
        czml.push(...trackLines(item.id, item.title ?? item.id, pieces, color, onGround));
        break;
      }
      case 'line': {
        // A polyline's vertices live in `polyline.positions`, NOT the packet's
        // top-level `position` — set the latter and Cesium draws nothing while
        // reporting no error, because the polyline graphic simply has no
        // hierarchy to build from.
        czml.push({
          id: item.id,
          name: item.title ?? item.id,
          description: item.description && asHtml(item.description),
          availability: availability(item.time, docInterval),
          polyline: polylineOf(ways.get(item)!, item.color ?? '#39c0ff', item.width ?? 3, liesOnGround(item)),
        });
        break;
      }
      case 'polygon': {
        // fillOpacity 0 is a real, load-bearing value (KML `<fill>0</fill>`,
        // simplestyle `"fill-opacity": 0`) meaning outline-only, so `??` — not
        // `||` — is what decides the default.
        const fillOpacity = item.fillOpacity ?? 0.5;
        const shared = { name: item.title ?? item.id, availability: availability(item.time, docInterval) };
        const [outline, ...ofHoles] = outlines?.get(item) ?? [];
        czml.push({
          id: item.id,
          ...shared,
          description: item.description && asHtml(item.description),
          polyline: outline,
          polygon: {
            positions: { cartographicDegrees: flatDegrees(item.positions) },
            ...(item.holes?.length ? { holes: { cartographicDegrees: item.holes.map(flatDegrees) } } : {}),
            fill: fillOpacity > 0,
            material: { solidColor: { color: cssToRgba(item.fillColor ?? '#39c0ff', fillOpacity) } },
            ...(outlines ? {} : { outline: (item.outlineWidth ?? 1) > 0, outlineColor: cssToRgba(outlineColorOf(item)) }),
            // Cesium only drapes a polygon onto terrain when it is NOT told to
            // honour per-vertex heights. Leaving this true on a 2D import pins
            // every vertex to h=0 and the shape vanishes inside any hill.
            perPositionHeight: !liesOnGround(item),
            arcType: 'GEODESIC',
          },
        });
        czml.push(...ofHoles.map((polyline, i) => ({ id: `${item.id}#hole${i}`, ...shared, polyline })));
        break;
      }
      case 'model': {
        czml.push({
          id: item.id,
          name: item.title ?? item.id,
          availability: availability(item.time, docInterval),
          position: { cartographicDegrees: flatDegrees([item.position]) },
          model: { gltf: item.gltf, scale: item.scale ?? 1 },
        });
        break;
      }
      case 'splat':
      case 'tileset': {
        const url = item.type === 'splat' ? item.tileset ?? item.splatUrl : item.tileset;
        if (url) {
          tilesets.push({
            id: item.id,
            url,
            kind: item.type === 'splat' ? 'gaussian-splat' : '3d-tiles',
            position: item.position,
            availability: availability(item.time, docInterval),
          });
        }
        break;
      }
    }
  }

  // Global renderable layers → tilesets too.
  for (const layer of story.layers ?? []) {
    if ((layer.kind === '3d-tiles' || layer.kind === 'gaussian-splat') && layer.uri) {
      const av = layer.availability;
      tilesets.push({
        id: layer.id,
        url: layer.uri,
        kind: layer.kind === 'gaussian-splat' ? 'gaussian-splat' : '3d-tiles',
        availability: av ? between(iso(av.start), iso((av.stop ?? av.end ?? bounds.stop) as string)) : undefined,
      });
    }
  }

  // Deduplicate tilesets by URL: a media reconstruction and an authored layer can
  // point at the same tileset.json/.splat — loading it twice causes z-fighting and
  // doubled VRAM. Keep the first occurrence.
  const seenUrls = new Set<string>();
  const dedupedTilesets = tilesets.filter((t) => (seenUrls.has(t.url) ? false : (seenUrls.add(t.url), true)));

  return { czml, tilesets: dedupedTilesets };
}

const standing = (p: GeoPoint): { heightReference?: string } => (standsOnGround(p) ? { heightReference: 'CLAMP_TO_GROUND' } : {});

/** CZML sampled positions are [secondsFromEpoch, lon, lat, height, …]. */
function relativeSamples(path: TrackSample[], onGround: boolean): number[] {
  const epoch = new Date(path[0].time).getTime();
  const out: number[] = [];
  let last: GeoPoint = path[0]!;
  let left = 0;
  const goTo = (point: GeoPoint, arrives: number): void => {
    // Cesium goes straight from one sample to the next. Over an ocean a flight has none for hours, and
    // straight on is through the Earth.
    if (!onGround && arrives - left > 60 && fartherThan(2, last, point)) {
      goTo(halfway(last, point), (left + arrives) / 2);
      goTo(point, arrives);
      return;
    }
    out.push(arrives, point.lon, point.lat, onGround ? 0 : heightOf(point));
    last = point;
    left = arrives;
  };
  for (const s of path) goTo(s, (new Date(s.time).getTime() - epoch) / 1000);
  return out;
}

type Track = Extract<Item, { type: 'track' }>;
interface Recording { path: TrackSample[]; onGround: boolean; pieces: TrackSample[][] }

/** All tracks, each in the order of its times, and in the pieces that light up as time passes. */
function recordingsOf(tracks: Track[]): Map<Item, Recording> {
  const most = Math.max(1, Math.min(PIECES_PER_TRACK, Math.floor(TRACK_PIECES / tracks.length)));
  const recordings = tracks.map((item): Recording => {
    // Don't trust input order; sort a copy by time before sampling.
    const path = [...item.path].sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    const onGround = liesOnGround({ ...item, path });
    // A recording has a point every second. A line needs one where the way turns.
    const pieces = piecesOf(onGround ? path.map((p) => ({ ...p, height: 0 })) : path, most).map((piece) => simplified(piece, 1));
    return { path, onGround, pieces };
  });
  const pieces = withFewPoints(recordings.flatMap((recording) => recording.pieces), TRACK_POINTS);
  let from = 0;
  for (const recording of recordings) recording.pieces = pieces.slice(from, from += recording.pieces.length);
  return new Map(recordings.map((recording, i) => [tracks[i]!, recording]));
}

/** A path in so many pieces of about the same length, or in none when it stays in one place. */
function piecesOf(path: TrackSample[], most: number): TrackSample[][] {
  const step = lengthOf(path) / most;
  const pieces: TrackSample[][] = [];
  let from = 0;
  let covered = 0;
  for (let i = 1; i < path.length; i += 1) {
    covered += metresBetween(path[i - 1]!, path[i]!);
    if (!covered || (covered < step && i < path.length - 1)) continue;
    pieces.push(path.slice(from, i + 1));
    from = i;
    covered = 0;
  }
  return pieces;
}

/**
 * The lines of a track: its whole way, softly, so that a file shows where it
 * goes as soon as it is open, and over it in full color what is already behind
 * the traveler. Cesium's own `path` can grow too, but works through every
 * sample again on every frame, which a phone cannot do for an afternoon's ride.
 * These lines never change. Each piece only appears when its time has come.
 */
function trackLines(id: string, name: string, pieces: TrackSample[][], color: string, onGround: boolean): CzmlPacket[] {
  if (!pieces.length) return [];
  const polyline = (way: readonly GeoPoint[], opacity: number) => ({
    positions: { cartographicDegrees: flatDegrees(splitLongLegs(way)) },
    // The dark edge keeps the line apart from snow, sand and water.
    material: { polylineOutline: { color: cssToRgba(color, opacity), outlineColor: cssToRgba('#07141c', opacity * 0.7), outlineWidth: 1.5 } },
    width: 6,
    clampToGround: onGround,
    arcType: 'GEODESIC',
  });
  const whole = pieces.flatMap((way, i) => (i ? way.slice(1) : way));
  return [{ id: `${id}#way`, name, polyline: polyline(whole, 0.55) }, ...pieces.map((way, i) => ({
    id: `${id}#piece${i}`,
    name,
    // Cesium's own last moment: what is behind the traveler stays.
    availability: between(iso(way.at(-1)!.time), '9999-12-31T24:00:00Z'),
    polyline: polyline(way, 1),
  }))];
}

type Area = Extract<Item, { type: 'polygon' }>;

/**
 * The outlines of areas, each followed by those of its holes, as closed lines. Cesium has no outline for an
 * area that lies on the ground, and in most browsers none that is wider than a pixel.
 */
function outlinesOf(areas: Area[]): Map<Item, unknown[]> {
  const rings = areas.filter(({ outlineWidth = 1 }) => outlineWidth > 0).flatMap((area) => {
    const onGround = liesOnGround(area);
    return [area.positions, ...(area.holes ?? [])].map((ring) => ({
      area,
      onGround,
      way: [...ring, ring[0]!].map(({ lat, lon, height }) => ({ lat, lon, height: onGround ? 0 : height })),
    }));
  });
  const ways = withFewPoints(rings.map(({ way }) => way), LINE_POINTS);
  const few = ways.reduce((n, way) => n + way.length + lengthOf(way) / 10_000, 0) <= OUTLINE_PIECES;
  const outlines = new Map<Item, unknown[]>(areas.map((area) => [area, []]));
  rings.forEach(({ area, onGround }, i) => outlines.get(area)!.push(
    polylineOf(ways[i]!, outlineColorOf(area), area.outlineWidth ?? 1, onGround && few)));
  return outlines;
}

const outlineColorOf = (area: Area): string => area.outlineColor ?? area.fillColor ?? '#ffffff';

/** `clampToGround` needs GEODESIC arcs. With RHUMB, Cesium silently ignores it. */
const polylineOf = (path: readonly GeoPoint[], color: string, width: number, clampToGround: boolean) => ({
  positions: { cartographicDegrees: flatDegrees(splitLongLegs(path)) },
  material: { solidColor: { color: cssToRgba(color) } },
  width,
  clampToGround,
  arcType: 'GEODESIC',
});

function lengthOf(path: readonly GeoPoint[]): number {
  let metres = 0;
  for (let i = 1; i < path.length; i += 1) metres += metresBetween(path[i - 1]!, path[i]!);
  return metres;
}

/**
 * These ways, or as few metres beside them as it takes to have no more than so many points in all. A short
 * street, a house or an island has few, and the long ways beside it are no reason to take them away.
 */
function withFewPoints<P extends GeoPoint>(ways: P[][], most: number): P[][] {
  const few = 5;
  let fewer = ways;
  for (let metres = 1; metres < 10_000 && fewer.reduce((n, way) => n + way.length, 0) > Math.max(most, few * ways.length); metres *= 2) {
    fewer = fewer.map((way) => (way.length > few ? simplified(way, metres) : way));
  }
  return fewer;
}

/** A ring/path → the flat `[lon, lat, height, …]` CZML position list. */
function flatDegrees(path: GeoPath): number[] {
  const out: number[] = [];
  for (const p of path) out.push(p.lon, p.lat, heightOf(p));
  return out;
}

function mediaCardHtml(item: Extract<Item, { type: 'photo' | 'video' }>): string {
  const src = item.type === 'photo' ? item.media.url : item.media.posterUrl ?? item.media.url;
  const cap = item.description ?? item.title ?? '';
  return `<div class="atlas-card"><img src="${asHtml(src)}" style="max-width:320px"/><p>${asHtml(cap)}</p></div>`;
}

/**
 * "#rgb" / "#rrggbb" / "#rrggbbaa" → CZML rgba [r,g,b,a] (0-255).
 *
 * `alpha` (0..1) overrides any alpha carried by the string. That split exists
 * because the two importers disagree about where opacity lives: simplestyle
 * keeps `fill` and `fill-opacity` in separate properties, while KML packs it
 * into the colour's leading byte. Both end up here.
 *
 * Exported because the KML serialiser needs the same permissive parse to build
 * `aabbggrr` — two colour parsers would drift.
 */
export function cssToRgba(hex: string, alpha?: number): { rgba: [number, number, number, number] } {
  let h = hex.replace('#', '').trim();
  // "#f0c" is a legal CSS shorthand and shows up in hand-written GeoJSON.
  if (h.length === 3 || h.length === 4) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const embedded = h.length >= 8 ? parseInt(h.slice(6, 8), 16) : NaN;
  const a = alpha != null ? Math.round(clamp01(alpha) * 255) : Number.isNaN(embedded) ? 255 : embedded;
  return { rgba: [Number.isNaN(r) ? 255 : r, Number.isNaN(g) ? 64 : g, Number.isNaN(b) ? 64 : b, a] };
}

const clamp01 = (n: number): number => (n < 0 ? 0 : n > 1 ? 1 : n);
