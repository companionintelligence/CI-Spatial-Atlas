import { localMaxZoom, localOnly } from '../localOnly.js';
/**
 * The maps Atlas may draw without an account, shared by the flat globe
 * (basemaps.ts), the layer catalogue and the headset globe (xr/ImageryGlobe.tsx).
 *
 * This file must not import Cesium: the headset page loads without it.
 *
 * Until 2026-12 a build without keys drew Esri's World Imagery from
 * server.arcgisonline.com. Esri's developer terms ask for an ArcGIS account and an
 * access token for that, and Apple's review guideline 5.2.2 asks an app to show it
 * may use the services it calls. EOX, by contrast, invite applications to use
 * their maps in return for credit (https://maps.eox.at). So a build without
 * keys draws EOX, and Esri is drawn only with `VITE_ARCGIS_API_KEY`.
 */

/**
 * WMTS root of the EOX Maps instance. A deployment can point this at its own
 * (`VITE_EOX_TILE_URL`) — EOX publish the recipe, and the public instance is a
 * courtesy, not a CDN we are entitled to hammer. The RESTful WMTS path is
 * `{root}/{layer}/default/{TileMatrixSet}/{TileMatrix}/{TileRow}/{TileCol}.jpg`,
 * i.e. z/y/x, which is what UrlTemplateImageryProvider's `{z}/{y}/{x}` gives.
 */
export const EOX_WMTS = 'https://tiles.maps.eox.at/wmts/1.0.0';

/**
 * The 2016 mosaic, and the only sensible default — see `s2cloudlessLicence`.
 * `_3857` is the Web Mercator variant; EOX also publish an EPSG:4326 variant
 * under the un-suffixed name, which would need a GeographicTilingScheme.
 */
export const EOX_DEFAULT_LAYER = 's2cloudless_3857';

/**
 * **Licence trap, and the reason this file does not simply take the newest
 * mosaic.** EOX relicensed Sentinel-2 cloudless partway through the series.
 * Read straight from their WMTS GetCapabilities on 2026-09-05:
 *
 *   - `s2cloudless` / `s2cloudless_3857` (2016)  → CC BY 4.0
 *   - `s2cloudless-2017[_3857]`                  → CC BY 4.0
 *   - `s2cloudless-2018` … `s2cloudless-2025`    → CC BY-**NC**-SA 4.0
 *
 * Atlas itself is PolyForm Noncommercial, but the company publishes it in app
 * stores and sells the servers it connects to, so the NonCommercial years are
 * not usable in a shipped build no matter how much better 2025 looks than 2016.
 * They stay reachable for a deployment entitled to them, but only by naming the
 * layer in `VITE_EOX_S2_LAYER`, and the credit then says NC out loud so nobody
 * ships one by accident. EOX sell a licence for the recent mosaics:
 * https://cloudless.eox.at.
 *
 * 2017 is CC BY as well but is not a whole Earth: checked on 2026-12-21, its
 * tiles are blank over San Francisco, Tokyo and Sydney.
 */
const S2_CC_BY_LAYERS = new Set([
  's2cloudless',
  's2cloudless_3857',
  's2cloudless-2017',
  's2cloudless-2017_3857',
]);

export function s2cloudlessLicence(layer: string): 'CC-BY-4.0' | 'CC-BY-NC-SA-4.0' {
  return S2_CC_BY_LAYERS.has(layer) ? 'CC-BY-4.0' : 'CC-BY-NC-SA-4.0';
}

/** `s2cloudless-2021_3857` → `2021`; the un-suffixed base layer is the 2016 mosaic. */
export function s2cloudlessYear(layer: string): string {
  return /s2cloudless-(\d{4})/.exec(layer)?.[1] ?? '2016';
}

/** Two of the mosaics also hold pictures from the year next to theirs. */
const SENTINEL_YEARS: Record<string, string> = { 2016: '2016 & 2017', 2018: '2017 & 2018' };

/**
 * The credit EOX require, word for word and with its links
 * (https://cloudless.eox.at/license-non-commercial, read on 2026-12-21), then
 * the licence with its link, which CC BY 4.0 §3(a) asks for. Cesium's Credit
 * renders (sanitised) HTML, so the links work on the map.
 */
export function s2cloudlessAttribution(layer: string): string {
  const year = s2cloudlessYear(layer);
  const nc = s2cloudlessLicence(layer) === 'CC-BY-NC-SA-4.0';
  const licence = nc
    ? '<a href="https://creativecommons.org/licenses/by-nc-sa/4.0/">CC BY-NC-SA 4.0 (non-commercial)</a>'
    : '<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>';
  return (
    'EOxCloudless <a href="https://cloudless.eox.at">https://cloudless.eox.at</a> by <a href="https://eox.at">EOX IT Services GmbH</a> ' +
    `(Contains modified Copernicus Sentinel data ${SENTINEL_YEARS[year] ?? year}), ${licence}`
  );
}

/** Sentinel-2 is 10 m per pixel, which level 14 already shows. Above it EOX only enlarge. */
export const EOX_MAX_LEVEL = 14;

const OSM_LINK = '<a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const EOX_LINK = '<a href="https://eox.at">EOX</a>';

/**
 * EOX's drawings of OpenStreetMap, each with the credit and the links that EOX's own demo map
 * (https://maps.eox.at) shows for it, as they ask. OpenStreetMap's own tile server is not for
 * apps (https://operations.osmfoundation.org/policies/tiles/).
 *
 * Each level is the last with new detail, measured over Paris on 2026-12-21.
 * EOX answer higher ones too, by enlarging, so asking for them only costs traffic.
 */
export const EOX_STREETS = {
  layer: 'osm_3857',
  maximumLevel: 14,
  credit: `<a href="https://maps.eox.at">OpenStreetMap</a> { Data © ${OSM_LINK} contributors, ` +
    `Rendering © ${EOX_LINK} and <a href="https://github.com/mapserver/basemaps">MapServer</a> }`,
};
export const EOX_TERRAIN = {
  layer: 'terrain-light_3857',
  maximumLevel: 13,
  credit: `<a href="https://maps.eox.at">Terrain Light</a> { Data © ${OSM_LINK} contributors and ` +
    `<a href="https://maps.eox.at/#data">others</a>, Rendering © ${EOX_LINK} }`,
};

/** Esri's credit line, required on the map itself. */
export const ESRI_IMAGERY_CREDIT =
  'Powered by Esri | Esri, Vantor, Earthstar Geographics, and the GIS User Community';

/** One of Esri's raster basemaps, for a build with an ArcGIS key. */
export function arcgisTileUrl(path: string, key: string): string {
  return (
    `https://ibasemaps-api.arcgis.com/arcgis/rest/services/${path}/MapServer/tile/{z}/{y}/{x}` +
    `?token=${encodeURIComponent(key)}`
  );
}

export interface SatelliteTiles {
  /** Web Mercator tile template with `{z}`, `{y}` and `{x}`. */
  url: string;
  /** Credit for the map, as HTML with its links. */
  credit: string;
  /** The same credit without markup, for text drawn inside a headset scene. */
  creditText: string;
  licence: string;
  maximumLevel: number;
  /** Whose pictures these are, in a word, for the layer list. */
  provider: 'esri' | 'eox' | 'local';
}

/** Who draws the satellite map on screen: this build's own choice, or Cesium ion in its place. */
export type SatelliteSource = SatelliteTiles['provider'] | 'ion';

type Env = Record<string, string | undefined>;

const buildEnv = (): Env => (import.meta as unknown as { env?: Env }).env ?? {};
const setting = (env: Env, key: string): string | undefined => env[key]?.trim() || undefined;

/** Web Mercator tile template of one EOX layer, from EOX or a deployment's own copy. */
export function eoxTileUrl(layer: string, env: Env = buildEnv()): string {
  if (localOnly()) return '/offline-maps/tiles/{z}/{x}/{y}';
  const root = setting(env, 'VITE_EOX_TILE_URL')?.replace(/\/+$/, '') ?? EOX_WMTS;
  return `${root}/${layer}/default/g/{z}/{y}/{x}.jpg`;
}

/** The satellite map for this build: Esri with a key, otherwise EOX. */
export function satelliteTiles(env: Env = buildEnv()): SatelliteTiles {
  if (localOnly()) return {
    url: '/offline-maps/tiles/{z}/{x}/{y}', credit: '© OpenStreetMap contributors (ODbL)',
    creditText: '© OpenStreetMap contributors (ODbL)', licence: 'ODbL-1.0', maximumLevel: localMaxZoom, provider: 'local',
  };
  const key = setting(env, 'VITE_ARCGIS_API_KEY');
  if (key) {
    return {
      url: arcgisTileUrl('World_Imagery', key),
      credit: ESRI_IMAGERY_CREDIT,
      creditText: ESRI_IMAGERY_CREDIT,
      licence: 'Esri terms of use',
      maximumLevel: 18,
      provider: 'esri',
    };
  }
  const layer = setting(env, 'VITE_EOX_S2_LAYER') ?? EOX_DEFAULT_LAYER;
  const credit = s2cloudlessAttribution(layer);
  return {
    url: eoxTileUrl(layer, env),
    credit,
    creditText: credit.replace(/<[^>]+>/g, ''),
    licence: s2cloudlessLicence(layer),
    maximumLevel: EOX_MAX_LEVEL,
    provider: 'eox',
  };
}
