import { localMaxZoom, localOnly, onDeviceOnly } from '../localOnly.js';
import * as Cesium from 'cesium';
import { dayAt, sunTime } from '../layers/model.js';
import type { AtlasMemory } from '../model/atlasModel.js';
import {
  arcgisTileUrl, eoxTileUrl, satelliteTiles, s2cloudlessYear, EOX_DEFAULT_LAYER, EOX_STREETS, EOX_TERRAIN,
} from './openMaps.js';

/**
 * Basemaps Atlas can draw, and the rules for which of them a given deployment
 * is allowed to offer.
 *
 * Attribution is not optional. These tiles are a third party's, every tile
 * request is egress to them, and their terms ask for the credit. Each entry
 * below therefore carries the credit Cesium draws on the map itself.
 *
 * ## Two tiers, and why the order in this list matters
 *
 * 1. **Open, no key.** EOX's Sentinel-2 mosaic and OpenStreetMap drawings (see
 *    openMaps.ts) and NASA GIBS (US Government work). No account, no metering,
 *    and a self-hostable server behind each one.
 * 2. **Keyed.** Esri, Mapbox, and (in the viewer, not here) Cesium ion and
 *    Google. Sharper, but metered and account-bound.
 *
 * Entries are ordered so that the *unconditional* ones never move. Anything
 * that appears only when a key is configured is appended, because a missing
 * token must drop entries off the end of the picker rather than reshuffle the
 * ones people already know the position of. An Esri key also puts Esri's own
 * pictures behind the satellite and street choices, in the same places.
 */
export interface Basemap {
  id: string;
  label: string;
  /** Shown in the layer switcher under the label. */
  hint: string;
  /**
   * Absent for the offline entry: it is the layer the globe already mounts
   * with, so selecting it means "remove any overlay", not "add one".
   *
   * The options bag is optional and every provider ignores what it does not
   * understand, so `entry.create()` with no arguments stays correct — the
   * viewer's basemap effect calls it exactly that way. It exists so the
   * date-aware GIBS layer can be handed the story clock without every other
   * entry having to care.
   */
  create?: (opts?: BasemapOptions) => Cesium.ImageryProvider;
  /**
   * Licence of the *tiles*, not of this code. Carried on the entry as well as
   * inside `create` so a licence audit (and the test suite) can read it without
   * constructing a provider and without a WebGL context.
   */
  licence?: string;
  /**
   * The credit text Cesium renders, duplicated here for the same reason. Every
   * entry with a `create` must have one: for CC BY, ODbL and Esri's terms alike
   * the attribution is a condition of use, so an entry without it is a licence
   * breach waiting to ship. `test/basemaps.test.ts` asserts exactly that.
   */
  attribution?: string;
  /** Colour correction for these pictures, set on the layer that draws them. */
  tone?: Tone;
  /**
   * The colour of the sea at the map's northern edge, as it looks on the globe. These maps end at
   * 85°, and what shows through at the pole is another picture, which reads as a hole. In the south
   * both are white.
   */
  polarSea?: string;
}

/** What the globe is made of where nothing covers it, and the northern sea of EOX's mosaic. */
export const OPEN_SEA = '#1a3256';

type Tone = Partial<Pick<Cesium.ImageryLayer, 'brightness' | 'contrast' | 'saturation' | 'gamma'>>;

/** Aerial photographs arrive a little flat and pale. */
export const AERIAL_TONE: Tone = { contrast: 1.11, saturation: 1.21, gamma: 0.78 };

/** EOX's mosaic arrives dark over forest and water. Raising gamma lifts those,
 * and leaves snow and desert, which are bright already, nearly as they are. */
const MOSAIC_TONE: Tone = { brightness: 0.92, contrast: 1.08, saturation: 1.15, gamma: 1.4 };

/**
 * Per-provider knobs, all optional.
 *
 * Only GIBS reads any of them today. Kept as one bag rather than a generic
 * because the viewer's basemap effect passes the same object to whichever entry
 * is selected and must not have to know which provider it got.
 */
export interface BasemapOptions {
  /**
   * GIBS: the day to draw, `YYYY-MM-DD`. Defaults to `gibsDefaultDate()`.
   * Ignored when `clock`/`times` are supplied — then the clock drives the date.
   */
  date?: string;
  /**
   * GIBS: drive the imagery date from a Cesium clock (the story clock, so
   * scrubbing the timeline scrubs the satellite imagery under the pins). Both
   * of these must be given together — Cesium throws if only one is present —
   * and `gibsDailyTimes()` builds the collection.
   */
  clock?: Cesium.Clock;
  times?: Cesium.TimeIntervalCollection;
}

export type ViteEnv = Record<string, string | undefined>;

/**
 * Vite freezes `import.meta.env` when it resolves the config, so this is a
 * snapshot, not a live read — which is fine, and is why the list-building below
 * takes the env as an argument instead of reaching for it. That keeps
 * `buildBasemaps()` a pure function of its input and testable without the
 * `import.meta.env` stubbing dance that `test/streetview.test.ts` had to work
 * around (see its `load()` comment).
 */
const readEnv = (): ViteEnv => (import.meta as unknown as { env?: ViteEnv }).env ?? {};

/** An env var, or undefined when unset *or* set to whitespace/empty. */
const setting = (env: ViteEnv, key: string): string | undefined => {
  const v = env[key]?.trim();
  return v ? v : undefined;
};

const tiles = (url: string, credit: string, maximumLevel: number) => () =>
  new Cesium.UrlTemplateImageryProvider({
    url,
    // On screen: each of these providers asks for its credit on the map itself,
    // not behind a "Data attribution" click.
    credit: new Cesium.Credit(credit, true),
    maximumLevel,
    // They all tile in Web Mercator (EPSG:3857). UrlTemplateImageryProvider
    // defaults to a GeographicTilingScheme (EPSG:4326), whose {z}/{y}/{x}
    // indices address entirely different tiles: the requests are well-formed but
    // never match, so the globe stays blank with no error to explain it.
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
  });

/**
 * Mapbox raster tiles. Same Web Mercator trap as above — without the
 * explicit tiling scheme the requests are well-formed and address tiles that do
 * not exist, and the globe stays blank with nothing logged to explain it.
 *
 * Both sources here serve 512px images over the *standard* slippy pyramid
 * (verified by fetching `10/175/408` from each and comparing the ground): the
 * "512 vs 256" choice changes how much detail is drawn into a tile, not which
 * tile the indices address. So one tiling scheme covers both, and tileWidth /
 * tileHeight must say 512 or Cesium's LOD maths refines a level too far and
 * fetches four times the tiles it needs.
 */
const mapbox = (path: string, credit: string, token: string) => () =>
  new Cesium.UrlTemplateImageryProvider({
    url: `https://api.mapbox.com/${path}?access_token=${token}`,
    // On screen too: Mapbox's attribution terms ask for the
    // notice on the map itself, not only behind the "Data attribution" link.
    credit: new Cesium.Credit(credit, true),
    // Both tilesets report maxzoom 22, and serve it — checked against the v4
    // TileJSON and by requesting a z22 tile from each.
    maximumLevel: 22,
    tileWidth: 512,
    tileHeight: 512,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
  });

// ---------------------------------------------------------------------------
// NASA GIBS (date-aware)
// ---------------------------------------------------------------------------

/**
 * GIBS is the interesting one for a 4D product: every tile request carries a
 * date, so the ground under a memory can be the ground *on the day of the
 * memory* rather than a timeless mosaic.
 *
 * Use the EPSG:3857 matrix, which doubles 1x1 → 2x2 → 4x4 exactly as Cesium's
 * WebMercatorTilingScheme does. GIBS's EPSG:4326 `250m` matrix has a 2x1 root
 * but then 3x2 at level 1, while Cesium's geographic scheme asks for 4x2 —
 * valid-looking URLs return HTTP 400 TileOutOfRange near the date line.
 */
/**
 * VIIRS true colour: global, daily, 250 m — the "Earth today" layer. NOAA-20 has taken these
 * pictures since 2018-01-05. Suomi NPP has the years before, and stopped on 2026-11-02.
 */
const satelliteOn = (day: string): string =>
  `VIIRS_${day < '2018-01-05' ? 'SNPP' : 'NOAA20'}_CorrectedReflectance_TrueColor`;

/** What a tile address asks for on one day. */
const gibsDay = (day: string) => ({ Time: day, Satellite: satelliteOn(day) });

/** Suomi NPP's first day. */
export const GIBS_FIRST_DATE = '2015-11-24';

/** The Web Mercator Level9 matrix set counts from 0. */
const GIBS_MAX_LEVEL = 9;

/**
 * Two UTC days back, `YYYY-MM-DD`.
 *
 * Not "today": GIBS builds the current day's mosaic as the satellite flies, so
 * a request for today returns a half-empty Earth with a ragged edge where the
 * swaths stop, and the browser's idea of "today" can be a day either side of
 * UTC anyway. Two days back is always a complete global mosaic.
 *
 * Note there are still gaps in the archive (the layer's GetCapabilities lists
 * its available ranges, e.g. 2024-06-01..03 are simply missing). A missing day
 * answers with a blank tile rather than an error, so a date-scrubbing UI should
 * treat "grey Earth" as normal and not as a failure.
 */
export function gibsDefaultDate(now: Date = new Date()): string {
  const d = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

const DAY = 24 * 60 * 60 * 1000;

/** Where a story is from one time on. The memories are its stops. */
type Stop = Pick<AtlasMemory, 'timeMs' | 'lon'>;

/**
 * One interval per day, each carrying the `Time` dimension GIBS wants.
 *
 * This is the optional date axis: hand the result plus the viewer's clock to
 * `create({ clock, times })` and Cesium re-requests imagery as the clock moves.
 * Bounded at ~30 years of days so a story with a nonsense date range cannot
 * allocate a million intervals.
 *
 * A day is the one of the place where the story is (`dayAt`). A stop counts until the next one, and the
 * first also before its time, as in `activeMemoryAt`. Stops on one day share an interval, because
 * Cesium loads the whole map again at every new one.
 */
export function gibsDailyTimes(from: Date, to: Date, stops: readonly Stop[] = []): Cesium.TimeIntervalCollection {
  const places: Stop[] = stops.length ? [...stops].sort((a, b) => a.timeMs - b.timeMs) : [{ timeMs: 0 }];
  const days: { day: string; start: number }[] = [];
  places.forEach(({ timeMs, lon }, i) => {
    let at = i ? Math.max(from.getTime(), timeMs) : from.getTime();
    const end = Math.min(places[i + 1]?.timeMs ?? Infinity, to.getTime() + 1);
    while (at < end && days.length < 11000 + places.length) {
      const day = dayAt(at, lon);
      if (day !== days.at(-1)?.day) days.push({ day, start: at });
      at += DAY - Cesium.Math.mod(sunTime(at, lon), DAY); // what is left of that day
    }
  });
  return new Cesium.TimeIntervalCollection(days.map(({ day, start }, i) => new Cesium.TimeInterval({
    // A day more at both ends: Cesium's clock may stand a hair outside of the window.
    start: Cesium.JulianDate.fromDate(new Date(i ? start : start - DAY)),
    stop: Cesium.JulianDate.fromDate(new Date(days[i + 1]?.start ?? to.getTime() + DAY)),
    isStopIncluded: false,
    data: gibsDay(day),
  })));
}

/**
 * Only attach the story clock when the whole window can be served by GIBS.
 * A timeless or older archive should still get a useful recent Earth, rather
 * than a grey globe from requests for days that predate the satellite.
 */
export function gibsTimesForWindow(
  from: Date,
  to: Date,
  latest: string = gibsDefaultDate(),
  stops: readonly Stop[] = [],
): Cesium.TimeIntervalCollection | null {
  // A day somewhere on Earth starts and ends up to twelve hours before or after the UTC one.
  const firstMs = Date.parse(GIBS_FIRST_DATE) - DAY / 2;
  const latestMs = Date.parse(latest) + 1.5 * DAY;
  const startMs = from.getTime();
  const stopMs = to.getTime();
  if (
    !Number.isFinite(startMs) || !Number.isFinite(stopMs) || !Number.isFinite(latestMs) ||
    startMs < firstMs || stopMs > latestMs || stopMs < startMs
  ) return null;
  const times = gibsDailyTimes(from, to, stops);
  for (let i = 0; i < times.length; i += 1) {
    const { Time } = times.get(i)!.data as { Time: string };
    if (Time < GIBS_FIRST_DATE || Time > latest) return null;
  }
  return times;
}

/**
 * NASA GIBS/EOSDIS imagery is a US Government work: no copyright, no licence to
 * comply with. NASA nonetheless *ask* for the acknowledgement, and it costs
 * nothing to give it, so it stands on the map like the others.
 */
const GIBS_CREDIT =
  'Imagery courtesy of <a href="https://earthdata.nasa.gov/gibs">NASA EOSDIS GIBS</a> (public domain)';

/** `ownLayer` is a deployment's choice. Without one, the day decides the satellite. */
const gibs = (ownLayer: string | undefined, fallbackDate: string) => (opts: BasemapOptions = {}) => {
  // Cesium throws if exactly one of clock/times is present, and a viewer that
  // passes neither is the common case — so the pair is spread in or left out
  // wholesale, and the static date is only used when no clock is driving.
  const driven = Boolean(opts.clock && opts.times);
  const day = opts.date ?? fallbackDate;
  return new Cesium.WebMapTileServiceImageryProvider({
    // The `{Time}` placeholder is filled from `dimensions` (or from the clock's
    // current interval when one is attached) — this is why GIBS is a
    // WebMapTileServiceImageryProvider and not a UrlTemplateImageryProvider
    // like everything else here: the URL-template provider has no dimension
    // support, so the date would be frozen at construction.
    url: `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${ownLayer ?? '{Satellite}'}/default/{Time}/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.jpeg`,
    layer: ownLayer ?? satelliteOn(day),
    style: 'default',
    format: 'image/jpeg',
    tileMatrixSetID: 'GoogleMapsCompatible_Level9',
    tileWidth: 256,
    tileHeight: 256,
    maximumLevel: GIBS_MAX_LEVEL,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    credit: new Cesium.Credit(GIBS_CREDIT, true),
    ...(driven
      ? { clock: opts.clock, times: opts.times }
      : { dimensions: gibsDay(day) }),
  });
};

// ---------------------------------------------------------------------------

/** For a deployment that draws OpenStreetMap itself. */
const OSM_CREDIT =
  '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors (ODbL)';

const ESRI_STREETS_CREDIT =
  'Powered by Esri | Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community';

type Drawn = Pick<Basemap, 'hint' | 'licence' | 'attribution' | 'polarSea' | 'create'>;

/** Streets: the deployment's own tile server, then Esri with a key, then EOX. */
function streets(env: ViteEnv, esriKey?: string): Drawn {
  // The template is taken whole, so `{s}` subdomains, `@2x` and `.jpg` endpoints all work.
  const own = setting(env, 'VITE_OSM_TILE_URL');
  if (own) {
    return { hint: 'OpenStreetMap', licence: 'ODbL-1.0', attribution: OSM_CREDIT, create: tiles(own, OSM_CREDIT, 19) };
  }
  if (esriKey) {
    return {
      hint: 'Esri World Street Map',
      licence: 'Esri terms of use',
      attribution: ESRI_STREETS_CREDIT,
      create: tiles(arcgisTileUrl('World_Street_Map', esriKey), ESRI_STREETS_CREDIT, 18),
    };
  }
  const { layer, credit, maximumLevel } = EOX_STREETS;
  return {
    hint: 'OpenStreetMap, drawn by EOX',
    licence: 'ODbL-1.0',
    attribution: credit,
    polarSea: '#99b3cc',
    create: tiles(eoxTileUrl(layer, env), credit, maximumLevel),
  };
}

/**
 * The whole picker, as a pure function of configuration.
 *
 * Exported for the tests — the module-level `BASEMAPS` is this applied to the
 * frozen `import.meta.env`, which is the only reason the env is threaded
 * through as an argument rather than read where it is used.
 */
export function buildBasemaps(env: ViteEnv = readEnv()): Basemap[] {
  if (localOnly()) {
    const globe: Basemap = { id: 'natural', label: 'Offline globe', hint: 'Built-in globe',
      attribution: 'Reto Stöckli / NASA Earth Observatory' };
    // The phone bundle has no Hub tile endpoint. Its road maps live in the native driver.
    if (onDeviceOnly()) return [globe];
    return [globe, {
      id: 'imagery', label: 'Hub map', hint: 'Downloaded region', licence: 'ODbL-1.0', attribution: OSM_CREDIT,
      create: tiles('/offline-maps/tiles/{z}/{x}/{y}', OSM_CREDIT, localMaxZoom),
    }];
  }
  const mapboxToken = setting(env, 'VITE_MAPBOX_TOKEN');
  const esriKey = setting(env, 'VITE_ARCGIS_API_KEY');
  const satellite = satelliteTiles(env);
  const mosaicYear = s2cloudlessYear(setting(env, 'VITE_EOX_S2_LAYER') ?? EOX_DEFAULT_LAYER);
  const gibsDate = setting(env, 'VITE_GIBS_DATE') ?? gibsDefaultDate();

  return [
    {
      id: 'natural',
      label: 'Offline globe',
      hint: 'NASA Blue Marble · Natural Earth backup',
      attribution: 'Blue Marble, July 2004 · Reto Stöckli / NASA Earth Observatory',
    },
    {
      id: 'imagery',
      label: 'Satellite',
      hint: satellite.provider === 'eox' ? `Sentinel-2 cloudless ${mosaicYear}` : 'Esri World Imagery',
      licence: satellite.licence,
      attribution: satellite.credit,
      tone: satellite.provider === 'eox' ? MOSAIC_TONE : AERIAL_TONE,
      polarSea: satellite.provider === 'eox' ? OPEN_SEA : undefined,
      create: tiles(satellite.url, satellite.credit, satellite.maximumLevel),
    },
    { id: 'streets', label: 'Streets', ...streets(env, esriKey) },
    {
      // EOX even with an Esri key: Esri's own terrain map ends at level 9 in most places.
      id: 'terrain',
      label: 'Terrain',
      hint: 'Shaded relief, drawn by EOX',
      licence: 'ODbL-1.0',
      attribution: EOX_TERRAIN.credit,
      polarSea: '#74818c',
      create: tiles(eoxTileUrl(EOX_TERRAIN.layer, env), EOX_TERRAIN.credit, EOX_TERRAIN.maximumLevel),
    },
    {
      id: 'gibs',
      label: 'Earth today',
      hint: 'NASA VIIRS · daily, 250 m',
      licence: 'Public domain (US Government work)',
      attribution: GIBS_CREDIT,
      create: gibs(setting(env, 'VITE_GIBS_LAYER'), gibsDate),
    },
    // Appended, and only when a token exists. Offering a basemap that answers
    // every tile request with 401 is worse than not offering it — the globe would
    // just stop having ground under the pins with no way to tell why — and
    // appending means a missing token drops entries off the end of the picker
    // instead of reshuffling the ones people already know the position of.
    ...(esriKey
      ? ([
          {
            id: 'dark',
            label: 'Dark',
            hint: 'Esri dark gray canvas',
            licence: 'Esri terms of use',
            attribution: ESRI_STREETS_CREDIT,
            create: tiles(arcgisTileUrl('Canvas/World_Dark_Gray_Base', esriKey), ESRI_STREETS_CREDIT, 16),
          },
        ] satisfies Basemap[])
      : []),
    ...(mapboxToken
      ? ([
          {
            id: 'mapbox-satellite',
            label: 'Mapbox Satellite',
            hint: 'Sharper imagery, down to the street',
            licence: 'Mapbox ToS (metered)',
            attribution: '© Mapbox © OpenStreetMap © Maxar',
            tone: AERIAL_TONE,
            create: mapbox(
              'v4/mapbox.satellite/{z}/{x}/{y}@2x.jpg90',
              '© Mapbox © OpenStreetMap © Maxar',
              mapboxToken,
            ),
          },
          {
            id: 'mapbox-outdoors',
            // Outdoors rather than Streets: on a globe you are usually looking at
            // ground, not at a junction. Streets renders that ground as near-white
            // paper, while Outdoors carries hillshade, landcover and contours, so
            // a memory pin sits on terrain you can recognise from orbit as well as
            // from a rooftop.
            label: 'Mapbox Outdoors',
            hint: 'Relief, contours & trails',
            licence: 'Mapbox ToS (metered)',
            attribution: '© Mapbox © OpenStreetMap',
            create: mapbox(
              'styles/v1/mapbox/outdoors-v12/tiles/512/{z}/{x}/{y}',
              '© Mapbox © OpenStreetMap',
              mapboxToken,
            ),
          },
        ] satisfies Basemap[])
      : []),
  ];
}

export const BASEMAPS: Basemap[] = buildBasemaps();

/** Satellite. The bundled orbital imagery stays underneath while its tiles arrive. */
export const DEFAULT_BASEMAP = 'imagery';

/**
 * The entry that means "draw nothing on top of the mounted base layer". Held as
 * a constant because the degradation order below has to end somewhere that
 * always exists, and this is the only entry that needs no network at all.
 */
export const OFFLINE_BASEMAP = 'natural';

/**
 * Which basemap to actually draw for a requested id — never undefined, never a
 * blank globe.
 *
 * The caller's id can be stale in ways that are nobody's fault: it is persisted
 * across sessions and comes back after a deployment dropped `VITE_MAPBOX_TOKEN`
 * or renamed a layer, and `BASEMAPS.find(...)` then answers `undefined`. The
 * viewer reads that as "no overlay", which silently leaves the globe on the
 * two-level offline raster — the exact unreadable state the rest of this file
 * exists to avoid, with nothing on screen to explain it.
 *
 * Degradation order, defined once here rather than at each call site:
 *
 *   1. the requested id, if the list still has it;
 *   2. `DEFAULT_BASEMAP` when present;
 *   3. the first entry that can draw anything at all;
 *   4. the offline entry — no network, always available, always pickable.
 */
export function resolveBasemap(id: string | undefined, list: Basemap[] = BASEMAPS): Basemap {
  const offline: Basemap = list.find((b) => !b.create) ?? {
    id: OFFLINE_BASEMAP,
    label: 'Offline globe',
    hint: 'Offline · always available',
  };
  if (!id) return list.find((b) => b.id === DEFAULT_BASEMAP) ?? offline;
  return (
    list.find((b) => b.id === id) ??
    list.find((b) => b.id === DEFAULT_BASEMAP) ??
    list.find((b) => b.create) ??
    offline
  );
}

/**
 * The 4096 × 2048 July 2004 composite comes from NASA's own image service:
 * https://assets.science.nasa.gov/dynamicimage/assets/science/esd/eo/images/bmng/bmng-topography-bathymetry/july/world.topo.bathy.200407.3x5400x2700.jpg?w=4096
 * Keep it same-origin. The date describes the static floor, not a forecast
 * or a historical satellite observation at the story's playhead.
 */
export async function offlineImagery(maxTextureSize: number): Promise<Cesium.ImageryProvider> {
  if (maxTextureSize >= 4096) {
    const source = new URL('./blue-marble-july-2004.jpg', import.meta.url).href;
    const page = 'https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/#july';
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Cesium.SingleTileImageryProvider.fromUrl(source, {
          credit: new Cesium.Credit(`<a href="${page}">Blue Marble · Reto Stöckli / NASA Earth Observatory</a>`),
        }),
        new Promise<never>((_, reject) => { timer = setTimeout(reject, 1800); }),
      ]);
    } catch {
      // On a cache miss or a slow connection use the small, tiled fallback.
    } finally {
      clearTimeout(timer);
    }
  }
  return Cesium.TileMapServiceImageryProvider.fromUrl(
    Cesium.buildModuleUrl('Assets/Textures/NaturalEarthII'),
  );
}
