import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import {
  BASEMAPS,
  DEFAULT_BASEMAP,
  OFFLINE_BASEMAP,
  buildBasemaps,
  gibsDailyTimes,
  gibsDefaultDate,
  gibsTimesForWindow,
  resolveBasemap,
  type Basemap,
} from '../src/renderers/basemaps.js';
import { s2cloudlessAttribution, s2cloudlessLicence, s2cloudlessYear } from '../src/renderers/openMaps.js';
import { loadMapCoverage } from '../src/localOnly.js';
import { createTerrain, openTerrainUrl, terrainCredit } from '../src/renderers/terrain.js';

/**
 * Basemap selection, and the licence obligations that come with the open tier.
 *
 * Two kinds of assertion live here. The first is the ordinary one: the picker
 * offers what the configuration can actually draw, and never nothing. The
 * second is a licence check — CC BY, ODbL and Esri's terms all make attribution
 * a *condition of use*, so an entry that can fetch tiles without carrying a
 * credit is not a cosmetic defect, it is a breach that ships silently. The
 * suite asserts the credit exists, that it names the right licence, and that
 * the EOX default is the CC BY year rather than one of the NonCommercial ones
 * that a published app may not use.
 *
 * Nothing here reaches the network: every provider is constructed and then
 * inspected, which is all Cesium needs (a tile request happens when a globe
 * asks for one, and there is no globe in a unit test).
 */

const ids = (list: Basemap[]) => list.map((b) => b.id);

describe('picker composition', () => {
  it('uses the built-in globe in a local-only phone app, keeping Hub tiles for the web app', async () => {
    vi.stubEnv('VITE_CI_LOCAL_ONLY', 'true');
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      await loadMapCoverage();
      expect(fetch).not.toHaveBeenCalled();
      const phone = buildBasemaps({});
      expect(ids(phone)).toEqual(['natural']);
      expect(resolveBasemap('imagery', phone).id).toBe('natural');
      vi.stubGlobal('Capacitor', undefined);
      expect(ids(buildBasemaps({}))).toEqual(['natural', 'imagery']);
    } finally {
      vi.unstubAllEnvs();
      vi.unstubAllGlobals();
    }
  });

  it('offers the open tier with no configuration at all', () => {
    const open = buildBasemaps({});
    expect(ids(open)).toEqual([
      'natural',
      'imagery',
      'streets',
      'terrain',
      'gibs',
    ]);
  });

  it('draws Esri only with an ArcGIS key, in the same places, plus its dark map', () => {
    const list = buildBasemaps({ VITE_ARCGIS_API_KEY: 'k' });
    expect(ids(list)).toEqual([...ids(buildBasemaps({})), 'dark']);
    const url = (id: string) => (list.find((b) => b.id === id)!.create!() as unknown as { url: string }).url;
    expect(url('imagery')).toContain('/World_Imagery/MapServer/');
    expect(url('streets')).toContain('/World_Street_Map/MapServer/');
    expect(url('terrain')).toContain('/terrain-light_3857/');
    for (const b of buildBasemaps({})) {
      if (b.create) expect((b.create() as unknown as { url: string }).url, b.id).not.toContain('arcgis');
    }
  });

  it('appends Mapbox only when a token is configured, without moving anything else', () => {
    const without = buildBasemaps({});
    const with_ = buildBasemaps({ VITE_MAPBOX_TOKEN: 'pk.test' });

    // The keyed entries land on the end: a deployment that drops its token
    // shortens the picker rather than reshuffling the entries people know the
    // position of.
    expect(ids(with_).slice(0, without.length)).toEqual(ids(without));
    expect(ids(with_).slice(without.length)).toEqual(['mapbox-satellite', 'mapbox-outdoors']);
  });

  it('treats a blank token as no token', () => {
    // An env var present but empty is the normal state of a `.env` copied from
    // `.env.example`; it must not put a basemap in the picker that 401s.
    expect(ids(buildBasemaps({ VITE_MAPBOX_TOKEN: '   ' }))).not.toContain('mapbox-satellite');
  });

  it('is what the module exports', () => {
    // BASEMAPS is buildBasemaps() over the frozen import.meta.env; the suite
    // runs with no keys, so it is the open set.
    expect(ids(BASEMAPS)).toEqual(ids(buildBasemaps({})));
    expect(ids(BASEMAPS)).toContain(DEFAULT_BASEMAP);
    expect(ids(BASEMAPS)).toContain(OFFLINE_BASEMAP);
  });
});

describe('attribution is a condition of use, not a nicety', () => {
  it('carries a credit and a licence on every entry that fetches tiles', () => {
    for (const b of buildBasemaps({ VITE_MAPBOX_TOKEN: 'pk.test', VITE_ARCGIS_API_KEY: 'k' })) {
      if (!b.create) continue;
      expect(b.attribution, `${b.id} has no attribution`).toBeTruthy();
      expect(b.licence, `${b.id} has no licence`).toBeTruthy();
    }
  });

  it('exempts only the offline entry, which fetches nothing', () => {
    const offline = buildBasemaps({}).filter((b) => !b.create);
    expect(ids(offline)).toEqual([OFFLINE_BASEMAP]);
  });

  it('puts the credit Cesium will render on the provider itself, and on the map', () => {
    // ODbL attribution belongs on the map, not behind a "Data attribution"
    // disclosure — the OSMF guidelines are explicit about it.
    for (const env of [{}, { VITE_MAPBOX_TOKEN: 'pk.test', VITE_ARCGIS_API_KEY: 'k' }]) {
      for (const b of buildBasemaps(env)) {
        if (!b.create) continue;
        const credit = b.create().credit!;
        expect(credit.html, b.id).toBe(b.attribution);
        expect(credit.showOnScreen, b.id).toBe(true);
      }
    }
    expect(buildBasemaps({}).find((b) => b.id === 'streets')!.attribution)
      .toContain('href="https://www.openstreetmap.org/copyright"');
  });
});

describe('EOX Sentinel-2 cloudless licensing', () => {
  it('defaults to a CC BY year, not a NonCommercial one', () => {
    const s2 = buildBasemaps({}).find((b) => b.id === DEFAULT_BASEMAP)!;
    expect(s2.licence).toBe('CC-BY-4.0');
    expect(s2.attribution).toContain('CC BY 4.0');
    // CC BY 4.0 wants the creator, the source, and an indication that the
    // material was modified.
    expect(s2.attribution).toContain('EOX IT Services GmbH');
    expect(s2.attribution).toContain('modified Copernicus Sentinel data');
  });

  it('knows which years EOX relicensed as NonCommercial', () => {
    expect(s2cloudlessLicence('s2cloudless_3857')).toBe('CC-BY-4.0');
    expect(s2cloudlessLicence('s2cloudless-2017_3857')).toBe('CC-BY-4.0');
    for (const year of [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]) {
      expect(s2cloudlessLicence(`s2cloudless-${year}_3857`)).toBe('CC-BY-NC-SA-4.0');
    }
  });

  it('says NonCommercial out loud when a deployment opts into a later year', () => {
    const s2 = buildBasemaps({ VITE_EOX_S2_LAYER: 's2cloudless-2024_3857' }).find(
      (b) => b.id === DEFAULT_BASEMAP,
    )!;
    expect(s2.licence).toBe('CC-BY-NC-SA-4.0');
    expect(s2.attribution).toContain('non-commercial');
    expect(s2.attribution).toContain('2024');
    expect(s2.hint).toContain('2024');
  });

  it('reads the year out of the layer name, defaulting to the 2016 mosaic', () => {
    expect(s2cloudlessYear('s2cloudless_3857')).toBe('2016');
    expect(s2cloudlessYear('s2cloudless')).toBe('2016');
    expect(s2cloudlessYear('s2cloudless-2021_3857')).toBe('2021');
    expect(s2cloudlessAttribution('s2cloudless-2021_3857')).toContain('2021');
  });
});

describe('self-hostable endpoints', () => {
  it('points at the deployment’s own tile servers when configured', () => {
    const list = buildBasemaps({
      VITE_EOX_TILE_URL: 'https://tiles.example.org/wmts/1.0.0/',
      VITE_OSM_TILE_URL: 'https://osm.example.org/{z}/{x}/{y}.png',
    });
    const s2 = list.find((b) => b.id === DEFAULT_BASEMAP)!.create!();
    const osm = list.find((b) => b.id === 'streets')!.create!();
    // Trailing slash trimmed, so the configured value can be pasted either way.
    expect((s2 as unknown as { url: string }).url).toBe(
      'https://tiles.example.org/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    );
    expect((osm as unknown as { url: string }).url).toBe('https://osm.example.org/{z}/{x}/{y}.png');
  });

  it('keeps Sentinel-2 on the Web Mercator pyramid its tile matrix set uses', () => {
    // The bug this guards: UrlTemplateImageryProvider defaults to EPSG:4326,
    // whose {z}/{y}/{x} indices address tiles that do not exist in EOX's `g`
    // matrix set. Well-formed requests, blank globe, nothing logged.
    const s2 = buildBasemaps({}).find((b) => b.id === DEFAULT_BASEMAP)!.create!();
    expect(s2.tilingScheme).toBeInstanceOf(Cesium.WebMercatorTilingScheme);
    // 10 m of ground per Sentinel-2 pixel is z14; anything past it is upsample.
    expect((s2 as unknown as { maximumLevel?: number }).maximumLevel).toBe(14);
  });
});

describe('NASA GIBS date axis', () => {
  it('asks for a completed day, not today’s half-built mosaic', () => {
    // GIBS assembles the current UTC day as the satellite flies, so "today"
    // is an Earth with a ragged edge where the swaths stop.
    expect(gibsDefaultDate(new Date('2026-09-05T04:00:00Z'))).toBe('2026-09-03');
    expect(gibsDefaultDate(new Date('2026-01-01T00:30:00Z'))).toBe('2025-12-30');
  });

  it('uses the Web Mercator matrix Cesium can address without out-of-range columns', () => {
    const gibs = buildBasemaps({ VITE_GIBS_DATE: '2024-07-04' }).find((b) => b.id === 'gibs')!;
    const provider = gibs.create!() as unknown as {
      url: string;
      dimensions: Record<string, string>;
      tileWidth: number;
      maximumLevel: number;
    };
    expect(provider.dimensions.Time).toBe('2024-07-04');
    expect(provider.url).toContain('/wmts/epsg3857/best/');
    expect(provider.url).toContain('{Time}');
    expect(provider.tileWidth).toBe(256);
    expect((provider as unknown as Cesium.ImageryProvider).tilingScheme).toBeInstanceOf(Cesium.WebMercatorTilingScheme);
    // 305 m a pixel. The matrix set has nothing finer.
    expect(provider.maximumLevel).toBe(9);
  });

  it('asks the satellite that was flying on that day', async () => {
    // Suomi NPP stopped on 2026-11-02, and NOAA-20 has no pictures before 2018-01-05.
    const asked = vi.spyOn(Cesium.ImageryProvider, 'loadImage').mockImplementation((_provider, url) => {
      layers.push(/best\/([^/]+)\/default\/([^/]+)/.exec((url as Cesium.Resource).url)!.slice(1).join(' '));
      return Promise.resolve({} as ImageBitmap);
    });
    const layers: string[] = [];
    const show = (env: Record<string, string>, date: string) =>
      buildBasemaps(env).find((b) => b.id === 'gibs')!.create!({ date }).requestImage(0, 0, 0);
    try {
      await show({}, '2018-01-04');
      await show({}, '2018-01-05');
      await show({}, '2026-12-19');
      await show({ VITE_GIBS_LAYER: 'Own' }, '2026-12-19');
      const clock = new Cesium.Clock({ currentTime: Cesium.JulianDate.fromIso8601('2016-06-01T12:00:00Z') });
      const times = gibsTimesForWindow(new Date('2016-06-01'), new Date('2016-06-02'))!;
      await buildBasemaps({}).find((b) => b.id === 'gibs')!.create!({ clock, times }).requestImage(0, 0, 0, new Cesium.Request());
    } finally { asked.mockRestore(); }
    expect(layers).toEqual([
      'VIIRS_SNPP_CorrectedReflectance_TrueColor 2018-01-04',
      'VIIRS_NOAA20_CorrectedReflectance_TrueColor 2018-01-05',
      'VIIRS_NOAA20_CorrectedReflectance_TrueColor 2026-12-19',
      'Own 2026-12-19',
      'VIIRS_SNPP_CorrectedReflectance_TrueColor 2016-06-01',
    ]);
  });

  it('takes an explicit date per call without rebuilding the list', () => {
    const gibs = BASEMAPS.find((b) => b.id === 'gibs')!;
    const provider = gibs.create!({ date: '2020-04-01' }) as unknown as {
      dimensions: Record<string, string>;
    };
    expect(provider.dimensions.Time).toBe('2020-04-01');
  });

  it('builds one clock interval per UTC day, inclusive of both ends', () => {
    const times = gibsDailyTimes(new Date('2024-03-01T18:00:00Z'), new Date('2024-03-04T02:00:00Z'));
    expect(times.length).toBe(4);
    expect((times.get(0)!.data as { Time: string }).Time).toBe('2024-03-01');
    expect((times.get(3)!.data as { Time: string }).Time).toBe('2024-03-04');
  });

  it('shows every memory the day of its own place, and loads the map again only for another day', () => {
    const stop = (time: string, lon?: number) => ({ timeMs: Date.parse(time), lon });
    const [auckland, samoa, tokyo, losAngeles] = [174.8, -171.8, 139.7, -118.2];
    const stops = [
      stop('2024-06-09T22:30:00Z', auckland), // the morning of June 10, before UTC gets there
      stop('2024-06-10T05:00:00Z', auckland),
      stop('2024-06-10T14:00:00Z', samoa), // over the date line, back in the night to June 10
      stop('2024-06-11T00:30:00Z', samoa), // still June 10
      stop('2024-06-12T16:00:00Z', tokyo),
      stop('2024-06-12T16:00:00Z', losAngeles), // two at one time: the later one counts
      stop('2024-06-13T03:00:00Z'), // no place
    ];
    const window = [new Date(stops[0]!.timeMs), new Date(stops.at(-1)!.timeMs)] as const;
    // A memory without a date stands at the end of the list.
    const times = gibsDailyTimes(...window, [...stops.slice(1), stops[0]!]);
    const shown = (date: Date) =>
      (times.findDataForIntervalContainingDate(Cesium.JulianDate.fromDate(date)) as { Time: string }).Time;
    expect(stops.map(({ timeMs }) => shown(new Date(timeMs)))).toEqual([
      '2024-06-10', '2024-06-10', '2024-06-10', '2024-06-10', '2024-06-12', '2024-06-12', '2024-06-13',
    ]);
    // Midnight in Auckland, by the sun, on the way to the third stop.
    expect(shown(new Date('2024-06-10T12:15:00Z'))).toBe('2024-06-10');
    expect(shown(new Date('2024-06-10T12:25:00Z'))).toBe('2024-06-11');
    expect(Array.from({ length: times.length }, (_, i) => (times.get(i)!.data as { Time: string }).Time)).toEqual([
      '2024-06-10', '2024-06-11', '2024-06-10', '2024-06-11', '2024-06-12', '2024-06-13',
    ]);
  });

  it('drives a dated story within the VIIRS archive and keeps older stories on recent imagery', () => {
    const available = gibsTimesForWindow(
      new Date('2024-07-03T12:00:00Z'),
      new Date('2024-07-04T18:00:00Z'),
      '2024-07-04',
    );
    expect(available?.length).toBe(2);
    expect((available?.get(0)?.data as { Time: string }).Time).toBe('2024-07-03');
    expect(gibsTimesForWindow(new Date('2010-01-01'), new Date('2010-01-02'), '2024-07-04')).toBeNull();
    expect(gibsTimesForWindow(new Date('2024-07-03'), new Date('2024-07-05'), '2024-07-04')).toBeNull();
  });

  it('counts the first and the last day of the archive where the story is', () => {
    const served = (time: string, lon: number) =>
      gibsTimesForWindow(new Date(time), new Date(time), '2024-07-04', [{ timeMs: Date.parse(time), lon }]) !== null;
    // UTC has another date at each of these times.
    expect(served('2024-07-05T06:00:00Z', -157.9)).toBe(true); // the evening of July 4 in Hawaii
    expect(served('2024-07-04T22:00:00Z', 174.8)).toBe(false); // the morning of July 5 in New Zealand
    expect(served('2015-11-23T22:00:00Z', 174.8)).toBe(true);
    expect(served('2015-11-24T06:00:00Z', -157.9)).toBe(false);
  });

  it('refuses to allocate a million intervals for a nonsense range', () => {
    const times = gibsDailyTimes(new Date('1900-01-01T00:00:00Z'), new Date('2400-01-01T00:00:00Z'));
    expect(times.length).toBeLessThanOrEqual(11001);
    // Years that need more than four digits, or a minus.
    expect(gibsDailyTimes(new Date('-000100-01-01'), new Date('+012000-01-01')).length).toBeLessThanOrEqual(11001);
  });
});

describe('resolveBasemap — the globe is always pickable', () => {
  const list = buildBasemaps({});

  it('returns the requested entry when it exists', () => {
    expect(resolveBasemap('streets', list).id).toBe('streets');
  });

  it('falls back to the default for an id that is no longer offered', () => {
    // The real case: a persisted 'mapbox-satellite' choice comes back after the
    // deployment dropped VITE_MAPBOX_TOKEN. `find` answers undefined, the
    // viewer reads that as "no overlay", and the globe silently sits on the
    // two-level offline raster with nothing on screen to explain it.
    expect(resolveBasemap('mapbox-satellite', list).id).toBe(DEFAULT_BASEMAP);
    // Choices from before Esri, CARTO and OpenStreetMap's own servers were dropped.
    for (const old of ['dark', 's2cloudless', 'osm', 'nonsense']) {
      expect(resolveBasemap(old, list).id).toBe(DEFAULT_BASEMAP);
    }
    expect(resolveBasemap(undefined, list).id).toBe(DEFAULT_BASEMAP);
  });

  it('falls through to something drawable when even the default is gone', () => {
    const noDefault = list.filter((b) => b.id !== DEFAULT_BASEMAP);
    const chosen = resolveBasemap('nonsense', noDefault);
    expect(chosen.create).toBeTypeOf('function');
  });

  it('ends at the offline entry rather than at undefined', () => {
    const offlineOnly = list.filter((b) => !b.create);
    expect(resolveBasemap('nonsense', offlineOnly).id).toBe(OFFLINE_BASEMAP);
    // Even an empty list — which cannot happen, but the caller cannot check —
    // answers with something that has an id.
    expect(resolveBasemap('nonsense', []).id).toBe(OFFLINE_BASEMAP);
  });
});

describe('terrain selection', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the deployment’s tileset and credit out of the environment', () => {
    expect(openTerrainUrl({})).toBeUndefined();
    expect(openTerrainUrl({ VITE_TERRAIN_URL: '  ' })).toBeUndefined();
    expect(openTerrainUrl({ VITE_TERRAIN_URL: 'https://dem.example.org/copernicus' })).toBe(
      'https://dem.example.org/copernicus',
    );
    // Never defaulted: attributing someone else's DEM to the wrong people is
    // worse than showing no credit at all.
    expect(terrainCredit({})).toBeUndefined();
    expect(terrainCredit({ VITE_TERRAIN_CREDIT: '© DLR e.V.' })).toBe('© DLR e.V.');
  });

  it('gives a flat globe rather than no globe when nothing is configured', async () => {
    // mapApp.tsx replaces the shared ion token Cesium ships with the configured one
    // (empty when unset), so "nothing configured" means an empty token. Left in
    // place, the shipped token sends this test to Cesium ion over the network,
    // and the answer depends on whether that release's token is still valid.
    const shipped = Cesium.Ion.defaultAccessToken;
    Cesium.Ion.defaultAccessToken = '';
    try {
      const { provider, source } = await createTerrain({ env: {} });
      expect(source).toBe('ellipsoid');
      expect(provider).toBeTruthy();
    } finally {
      Cesium.Ion.defaultAccessToken = shipped;
    }
  });

  it('falls back loudly when a configured tileset cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // `.invalid` is reserved by RFC 2606 and never resolves, so this cannot
    // reach the network however the environment implements fetching.
    const { source } = await createTerrain({
      env: { VITE_TERRAIN_URL: 'https://terrain.invalid/tiles' },
      timeoutMs: 50,
    });
    expect(source).toBe('ellipsoid');
    // An operator who configured a terrain URL needs to know it did not load:
    // the only other symptom is a globe that looks subtly, unaccountably flat.
    expect(warn).toHaveBeenCalled();
  });
});
