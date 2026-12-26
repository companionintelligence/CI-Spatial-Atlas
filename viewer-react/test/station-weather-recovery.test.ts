import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const stationList = [
  ['FAR01', 'Harbor', 30.3, -90, 'America/Chicago', 1990, null],
  ['NEAR1', 'Garden', 30, -90, 'America/Chicago', 1990, null],
  ['NEAR2', 'Park', 30.1, -90, 'America/Chicago', 1990, null],
];
const visit = { id: 'private-id', lat: 30.012345, lon: -90.012345, timeMs: Date.UTC(2024, 6, 18, 13, 27) };
const header = 'year,month,day,hour,temp,coco,prcp,temp_source\n';
const reports = header + '2024,7,18,13,22,8,0.4,metar\n2024,7,19,13,25,3,0,ghcnh';

beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllGlobals());

describe('personal station weather', () => {
  it.each(['missing year', 'missing hour'])('uses a second nearby station for a %s and skips a nearer gap', async missing => {
    const fetch = vi.fn(async (url: string) => {
      if (url === '/weather-stations.json') return Response.json(stationList);
      if (url.endsWith('NEAR1.csv.gz')) return missing === 'missing year'
        ? new Response(null, { status: 404 })
        : new Response(header + '2024,7,18,13,,1,0,ghcnh');
      return new Response(reports);
    });
    vi.stubGlobal('fetch', fetch);
    const { weatherAt, lookUpWeather } = await import('../src/memory/stationWeather.js');
    expect(await lookUpWeather(visit)).toBe(true);
    expect(weatherAt(visit)).toMatchObject({ tempC: 22, label: 'Rain', day: { stationId: 'NEAR2' } });
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      '/weather-stations.json', 'https://data.meteostat.net/hourly/2024/NEAR1.csv.gz',
      'https://data.meteostat.net/hourly/2024/NEAR2.csv.gz',
    ]);
    expect(weatherAt({ ...visit, timeEstimated: true })).toBeNull();
  });

  it('never sends a third station ID and stops on an explicit offline error', async () => {
    const fetch = vi.fn(async (url: string) => url === '/weather-stations.json'
      ? Response.json(stationList) : new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    const { lookUpWeather } = await import('../src/memory/stationWeather.js');
    expect(await lookUpWeather({ ...visit, timeEstimated: true })).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(await lookUpWeather(visit)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
    fetch.mockRejectedValueOnce(new Error('Offline'));
    await expect(lookUpWeather(visit)).rejects.toThrow('Offline');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('uses the second station when a missing year lacks cross-origin headers', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url === '/weather-stations.json') return Response.json(stationList);
      if (url.endsWith('NEAR1.csv.gz')) throw new TypeError('Failed to fetch');
      return new Response(reports);
    });
    vi.stubGlobal('fetch', fetch);
    const { weatherAt, lookUpWeather } = await import('../src/memory/stationWeather.js');
    expect(await lookUpWeather(visit)).toBe(true);
    expect(weatherAt(visit)).toMatchObject({ tempC: 22, day: { stationId: 'NEAR2' } });
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('keeps Retry when a station was unreadable and never asks a third station', async () => {
    const fetch = vi.fn(async (url: string) => {
      if (url === '/weather-stations.json') return Response.json(stationList);
      if (url.endsWith('NEAR1.csv.gz')) throw new TypeError('Failed to fetch');
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetch);
    const { lookUpWeather } = await import('../src/memory/stationWeather.js');
    await expect(lookUpWeather(visit)).rejects.toThrow('Station archive unreachable');
    expect(fetch).toHaveBeenCalledTimes(3);
    vi.stubGlobal('navigator', { onLine: false });
    await expect(lookUpWeather(visit)).rejects.toThrow('Failed to fetch');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('decodes gzip in older WebViews and normalizes the inventory’s non-IANA timezone', async () => {
    vi.stubGlobal('AbortSignal', undefined);
    vi.stubGlobal('DecompressionStream', undefined);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/weather-stations.json'
      ? Response.json([['65306', 'Kandi', 11.1333, 2.9333, 'Africa/PortoNovo', 1949, null]])
      : new Response(gzipSync(reports))));
    const { weatherAt, lookUpWeather } = await import('../src/memory/stationWeather.js');
    const point = { ...visit, lat: 11.13, lon: 2.93 };
    expect(await lookUpWeather(point)).toBe(true);
    expect(weatherAt(point)).toMatchObject({ tempC: 22, day: { zone: 'Africa/Porto-Novo' } });
  });

  it('uses the photo calendar across a station border and carries a corrected day into XR', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, text: string) => store.set(key, text) });
    const fetch = vi.fn(async (url: string) => url === '/weather-stations.json'
      ? Response.json(stationList)
      : new Response(header + '2024,7,18,3,18,1,0,metar\n2024,7,18,4,19,2,0,metar'));
    vi.stubGlobal('fetch', fetch);
    const web = await import('../src/memory/stationWeather.js');
    // Midnight in Eastern time is still yesterday at this Central station.
    const before = { ...visit, timeZone: 'America/New_York', timeMs: Date.UTC(2024, 6, 18, 3, 10) };
    const after = { ...before, timeMs: Date.UTC(2024, 6, 18, 4, 10) };
    expect(await web.lookUpWeather(before)).toBe(true);
    expect(web.weatherAt(before)?.day?.date).toBe('2024-07-17');
    const reading = web.weatherAt(after);
    expect(reading).toMatchObject({ tempC: 19, day: { date: '2024-07-18', zone: 'America/New_York' } });
    expect(reading?.day?.hours[0]?.tempC).toBe(19);
    web.retainWeatherDay(reading?.day);
    vi.resetModules();
    fetch.mockClear();
    const xr = await import('../src/memory/stationWeather.js');
    const unsubscribe = xr.subscribeWeather(() => {});
    await vi.waitFor(() => expect(xr.weatherAt(after)).toMatchObject({ tempC: 19, day: { date: '2024-07-18' } }));
    unsubscribe();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]![0]).toBe('/weather-stations.json');
  });

  it('restores only the requested station day after XR navigation, without another external request', async () => {
    const data = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => data.get(key), setItem: (key: string, text: string) => data.set(key, text) });
    const fetch = vi.fn(async (url: string) => url === '/weather-stations.json'
      ? Response.json(stationList) : new Response(reports));
    vi.stubGlobal('fetch', fetch);
    const web = await import('../src/memory/stationWeather.js');
    expect(await web.lookUpWeather({ ...visit, weather: { tempC: 35, code: 0 } })).toBe(true);
    const stored = [...data.values()].join('');
    expect(stored).toContain('NEAR1');
    for (const value of [visit.id, visit.lat, visit.lon, visit.timeMs, -90, 'Garden']) expect(stored).not.toContain(String(value));
    vi.resetModules();
    fetch.mockClear();
    const xr = await import('../src/memory/stationWeather.js');
    const redraw = vi.fn();
    const unsubscribe = xr.subscribeWeather(redraw);
    await vi.waitFor(() => expect(redraw).toHaveBeenCalledOnce());
    unsubscribe();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0][0]).toBe('/weather-stations.json');
    expect(xr.weatherAt(visit)).toMatchObject({ tempC: 22, day: { stationId: 'NEAR1' } });
    expect(xr.weatherAt(visit, visit.timeMs + 86400000)).toBeNull();
  });

  it('keeps at most four days, and still works with denied session storage', async () => {
    let data = '';
    vi.stubGlobal('sessionStorage', { getItem: () => data, setItem: (_key: string, text: string) => { data = text; } });
    const contents = header + [18, 19, 20, 21, 22, 23].map(d => '2024,7,' + d + ',13,18,1,0,ghcnh').join('\n');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url === '/weather-stations.json'
      ? Response.json(stationList) : new Response(contents)));
    const { lookUpWeather } = await import('../src/memory/stationWeather.js');
    for (let d = 0; d < 5; d++) expect(await lookUpWeather({ ...visit, timeMs: visit.timeMs + d * 86400000 })).toBe(true);
    expect(JSON.parse(data)).toHaveLength(4);
    vi.stubGlobal('sessionStorage', { getItem() { throw new Error('Denied'); } });
    expect(await lookUpWeather({ ...visit, timeMs: visit.timeMs + 5 * 86400000 })).toBe(true);
  });
});

describe('photo weather hour', () => {
  const photo = { ...visit, id: 'mem:test-one', itemType: 'photo', media: { kind: 'image' } as const };

  it('only offers a choice for personal photos under an active history approval', async () => {
    const { canChoosePhotoWeather, choosePhotoWeather } = await import('../src/memory/stationWeather.js');
    expect(canChoosePhotoWeather(photo)).toBe(false);
    vi.stubGlobal('sessionStorage', {
      getItem: () => JSON.stringify({ accessToken: 'fixture', refreshToken: 'fixture', expiresAt: 9999999999999, draftScope: 'fixture' }),
    });
    expect(canChoosePhotoWeather(photo)).toBe(true);
    expect(canChoosePhotoWeather({ ...photo, id: 'sb-postcard-025' })).toBe(false);
    expect(canChoosePhotoWeather({ ...photo, timeEstimated: true })).toBe(false);
    expect(canChoosePhotoWeather({ ...photo, itemType: 'video', media: { kind: 'video' } })).toBe(false);
    expect(choosePhotoWeather(photo, 1)).toBe(false);
  });

  it('switches the weather without touching the photo, timeline, other visits or other approvals', async () => {
    const store = new Map<string, string>();
    const approve = (draftScope: string) => store.set('atlas.history.grant', JSON.stringify({
      accessToken: 'fixture', refreshToken: 'fixture', expiresAt: 9999999999999, draftScope,
    }));
    approve('test-approval-a');
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => store.get(key), setItem: (key: string, text: string) => store.set(key, text) });
    const fetch = vi.fn(async (url: string) => url === '/weather-stations.json' ? Response.json(stationList)
      : new Response(reports + '\n2024,7,18,15,26,1,0,ghcnh'));
    vi.stubGlobal('fetch', fetch);
    const web = await import('../src/memory/stationWeather.js');
    const stop = Object.freeze({ ...photo, weather: { tempC: 15, code: 3 } });
    expect(await web.lookUpWeather(stop)).toBe(true);
    expect(web.weatherAt(stop)).toMatchObject({ tempC: 15, code: 3 });
    fetch.mockClear();
    expect(web.choosePhotoWeather(stop, 12)).toBe(false); // no report
    expect(web.choosePhotoWeather(stop, 10)).toBe(true);
    expect(web.weatherAt(stop)).toMatchObject({ tempC: 26, code: 0, overrideClock: 'Jul 18, 10 AM CDT' });
    expect(web.weatherAt({ ...stop, id: 'mem:test-two' })?.overrideClock).toBeUndefined();
    const scene = { ...photo, id: 'sb-' + photo.id };
    expect(web.weatherAt(scene)?.overrideClock).toBeUndefined();
    const others = [
      { ...scene, lat: 32 }, { ...scene, timeMs: scene.timeMs + 1 },
      { ...scene, id: 'sb-mem:test-two' }, { ...scene, timeEstimated: true },
    ];
    web.linkPhotoWeather([scene, ...others], [stop]);
    expect(web.weatherAt(scene)).toMatchObject({ tempC: 26, overrideClock: 'Jul 18, 10 AM CDT' });
    for (const other of others) expect(web.canChoosePhotoWeather(other)).toBe(false);
    expect(web.weatherAt(stop, Date.UTC(2024, 6, 18, 15))?.overrideClock).toBeUndefined();
    expect(stop.timeMs).toBe(visit.timeMs);
    expect(fetch).not.toHaveBeenCalled();
    expect(store.get('atlas.photo-weather.v1')).not.toMatch(/test-approval-a|fixture|mem:test-one|2024-07|30\.012345/);
    approve('test-approval-b');
    expect(web.weatherAt(stop)?.overrideClock).toBeUndefined();
    expect(web.weatherAt(scene)?.overrideClock).toBeUndefined();
    approve('test-approval-a');
    vi.resetModules();
    const xr = await import('../src/memory/stationWeather.js');
    const redraw = vi.fn();
    const unsubscribe = xr.subscribeWeather(redraw);
    await vi.waitFor(() => expect(redraw).toHaveBeenCalledOnce());
    expect(xr.weatherAt(stop)).toMatchObject({ tempC: 26, overrideClock: 'Jul 18, 10 AM CDT' });
    const returned = { ...photo, id: 'sb-' + photo.id };
    xr.linkPhotoWeather([returned], [stop]);
    expect(xr.weatherAt(returned)?.overrideClock).toBe('Jul 18, 10 AM CDT');
    expect(xr.choosePhotoWeather(returned, null)).toBe(true);
    expect(xr.weatherAt(returned)).toMatchObject({ tempC: 15, code: 3 });
    expect(xr.weatherAt(stop)).toMatchObject({ tempC: 15, code: 3 });
    expect(xr.weatherAt(stop)?.overrideClock).toBeUndefined();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/weather-stations.json']);
    unsubscribe();
  });
});
