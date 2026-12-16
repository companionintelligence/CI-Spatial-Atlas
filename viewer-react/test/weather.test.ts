import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchMemoryWeather, weatherFromMetadata } from '../src/memory/weather.js';
import { deriveModel } from '../src/model/atlasModel.js';
import type { Story } from '@companion-atlas/story';

/** UTC epoch hours; temperature encodes (dayIndex, hour) so a wrong pick is
 * unmistakable rather than merely a degree or two off. */
function archive(days: string[], hole?: string) {
  const time: number[] = [];
  const temperature_2m: (number | null)[] = [];
  const weather_code: (number | null)[] = [];
  const cloud_cover: (number | null)[] = [];
  const precipitation: (number | null)[] = [];
  const snowfall: (number | null)[] = [];
  const wind_speed_10m: (number | null)[] = [];
  const shortwave_radiation: (number | null)[] = [];
  days.forEach((day, d) => {
    for (let h = 0; h < 24; h++) {
      const stamp = `${day}T${String(h).padStart(2, '0')}:00`;
      time.push(Date.parse(stamp + ':00Z') / 1000);
      const missing = hole === stamp;
      temperature_2m.push(missing ? null : d * 10 + h);
      weather_code.push(missing ? null : 0);
      cloud_cover.push(missing ? null : 78);
      precipitation.push(missing ? null : 0.8);
      snowfall.push(missing ? null : 0);
      wind_speed_10m.push(missing ? null : 14);
      shortwave_radiation.push(missing ? null : 185);
    }
  });
  return { hourly: { time, temperature_2m, weather_code, cloud_cover, precipitation, snowfall, wind_speed_10m, shortwave_radiation } };
}

const OCT = ['2015-10-21', '2015-10-22', '2015-10-23'];

function stubFetch(body: unknown) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(String(url));
    return { ok: true, json: async () => body } as Response;
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('historical weather', () => {
  it('reads the exact UTC hour across a local calendar-day boundary', async () => {
    const calls = stubFetch(archive(OCT));
    // 7:00 PM on 21 Oct in Los Angeles is 02:00 UTC on 22 Oct.
    const w = await fetchMemoryWeather(33.9560, -118.3707, Date.UTC(2015, 9, 22, 2, 0));

    expect(w?.tempC).toBe(12); // UTC day 1, hour 02
    expect(calls[0]).toContain('start_date=2015-10-22&end_date=2015-10-22');
    expect(calls[0]).toContain('timezone=GMT&timeformat=unixtime');
  });

  it('gives each memory its own hour from one shared request', async () => {
    const calls = stubFetch(archive(OCT));
    // Same venue, same UTC day, two visits.
    const morning = await fetchMemoryWeather(40.1, -74.1, Date.UTC(2015, 9, 22, 16, 0));
    const afternoon = await fetchMemoryWeather(40.1, -74.1, Date.UTC(2015, 9, 22, 20, 0));

    // Caching a single reading per place-day handed every visit to a venue the
    // weather of whichever one was focused first.
    expect(morning?.tempC).toBe(26);
    expect(afternoon?.tempC).toBe(30);
    expect(calls).toHaveLength(1);
    expect(morning).toMatchObject({
      cloudCoverPct: 78, precipitationMm: 0.8, snowfallCm: 0,
      windSpeedKmh: 14, shortwaveRadiationWm2: 185,
      source: 'open-meteo-reanalysis', attribution: { licence: 'CC BY 4.0' },
    });
  });

  it('reports nothing when the archive has no reading for that hour', async () => {
    stubFetch(archive(OCT, '2015-10-22T02:00'));
    // The inspector drops the chip entirely on null — a blank chip would read as
    // a broken lookup rather than an unknown sky.
    await expect(fetchMemoryWeather(51.5, -0.1, Date.UTC(2015, 9, 22, 2, 0))).resolves.toBeNull();
  });

  it('reports nothing when the fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(fetchMemoryWeather(-33.9, 151.2, Date.UTC(2015, 9, 22, 2, 0))).resolves.toBeNull();
  });

  it('shows embedded Story weather immediately and gives it priority over modeled fields', async () => {
    const metadata = { weather: { tempC: 23, weatherCode: 1, cloudCoverPct: 20, windSpeedKmh: 8 } };
    expect(weatherFromMetadata(metadata)).toMatchObject({
      tempC: 23, code: 1, label: 'Partly cloudy', cloudCoverPct: 20, source: 'embedded',
    });
    stubFetch(archive(['2020-01-03']));
    const enriched = await fetchMemoryWeather(48.1, 11.5, Date.UTC(2020, 0, 3, 5), undefined, metadata);
    expect(enriched).toMatchObject({
      tempC: 23, code: 1, label: 'Partly cloudy', cloudCoverPct: 20, windSpeedKmh: 8,
      precipitationMm: 0.8, source: 'mixed', attribution: { licence: 'CC BY 4.0' },
    });
  });

  it('keeps embedded Story weather when the archive is offline', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const embedded = { temperatureC: 16, weather_code: 2, precipitationMm: 0 };
    const w = await fetchMemoryWeather(60.1, 11.5, Date.UTC(2020, 0, 3, 5), undefined, embedded);
    expect(w).toMatchObject({ tempC: 16, code: 2, precipitationMm: 0, source: 'embedded' });
    expect(w?.attribution).toBeUndefined();
  });

  it('uses a complete attached record without any API request', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const metadata = { weather: {
      tempC: '20', code: 3, cloudCoverPct: 70, precipitationMm: 0,
      snowfallCm: 0, windSpeedKmh: 12, shortwaveRadiationWm2: 200,
    } };
    const w = await fetchMemoryWeather(12, 34, Date.UTC(2020, 0, 3, 5), undefined, metadata);
    expect(w).toMatchObject({ tempC: 20, code: 3, source: 'embedded' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not request archive dates or coordinates outside its supported range', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    await expect(fetchMemoryWeather(91, 0, Date.UTC(2020, 0, 3))).resolves.toBeNull();
    await expect(fetchMemoryWeather(0, 0, Date.UTC(1930, 0, 3))).resolves.toBeNull();
    await expect(fetchMemoryWeather(0, 0, Date.now() + 86_400_000)).resolves.toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('carries media EXIF weather into the focused Memory model', () => {
    const embedded = { tempC: 21, code: 0, cloudCoverPct: 4 };
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 'weather-story', title: 'Weather', scenes: [],
      media: [{ id: 'photo', kind: 'image', uri: 'https://example.com/photo.jpg',
        capturedAt: '2020-01-03T05:00:00Z', location: { lat: 48.1, lon: 11.5 },
        exif: { weather: embedded } }],
    };
    expect(deriveModel(story).focused?.weather).toEqual(embedded);
  });

  it('carries item provenance weather into a located marker', () => {
    const embedded = { tempC: 9, code: 61, precipitationMm: 2 };
    const story: Story = {
      schema: 'companion.atlas/story@1', id: 'marker-weather', title: 'Weather', scenes: [],
      items: [{ id: 'place', type: 'marker', position: { lat: 48.1, lon: 11.5 },
        time: { at: '2020-01-03T05:00:00Z' }, source: { kind: 'import', weather: embedded } }],
    };
    expect(deriveModel(story).focused?.weather).toEqual(embedded);
  });
});
