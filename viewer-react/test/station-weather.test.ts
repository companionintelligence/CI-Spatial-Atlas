import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { loadStory } from '@companion-atlas/story';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookUpWeather, parseStationCsv, weatherAt } from '../src/memory/stationWeather.js';
import { weatherScenePreset } from '../src/renderers/historicalAtmosphere.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { DayWeather } from '../src/ui/DayWeather.js';

const story = loadStory(JSON.parse(readFileSync(new URL('../public/stories/world-postcards.json', import.meta.url), 'utf8')));
const { memories } = deriveModel(story);
const bridge = memories.find(m => m.title === 'Brooklyn Bridge on foot')!;
const privateStop = { ...bridge, id: 'local-file', title: 'Private dinner', weather: undefined };

afterEach(() => vi.unstubAllGlobals());

describe('attributed historical weather', () => {
  it('covers the 300 example memories from packaged station series without requests', () => {
    const get = vi.fn();
    vi.stubGlobal('fetch', get);
    const all = memories.map(m => weatherAt(m));
    expect(all.length).toBe(300);
    expect(all.every(w => w?.day && w.source === 'meteostat')).toBe(true);
    expect(all.every(w => w?.day && w.day.distanceKm <= 50)).toBe(true);
    expect(get).not.toHaveBeenCalled();
  });

  it('selects the Brooklyn station hour and local calendar day, with full-day rain and attribution', () => {
    const reading = weatherAt(bridge);
    expect(reading).toMatchObject({
      tempC: 5.6, label: 'Rain', precipitationMm: 4.5, attribution: { licence: 'CC BY 4.0' },
      day: { date: '2026-03-05', instant: Date.parse('2026-03-05T14:00Z'), zone: 'America/New_York',
        stationId: 'KNYC0', highC: 7.8, lowC: 3.3, precipitationMm: 25.2 },
    });
    expect(reading?.day?.hours[0]?.epochHour).toBe(Date.parse('2026-03-05T05:00Z') / 3600000);
    expect(weatherScenePreset(reading)?.precipitation.kind).toBe('rain');
    const html = renderToStaticMarkup(createElement(DayWeather, { memory: bridge, weather: reading }));
    expect(html).toContain('Meteostat');
    expect(html).toContain('Explore hourly weather');
    expect(html).toContain('CC BY 4.0');
    expect(html).toContain('9:00 AM');
    expect(html).toContain('25.2 mm');
    expect(html).not.toContain('Look up weather');
  });

  it('claims no hour for a stop dated without one', async () => {
    const get = vi.fn();
    vi.stubGlobal('fetch', get);
    for (const unknown of [{ day: '2026-03-05', timeEstimated: true }, { day: undefined, timeEstimated: true, undated: true }]) {
      const dated = { ...bridge, ...unknown, weather: undefined };
      expect(weatherAt(dated)).toBeNull();
      expect(await lookUpWeather({ ...privateStop, ...unknown })).toBe(false);
      expect(renderToStaticMarkup(createElement(DayWeather, { memory: dated }))).not.toContain('Look up weather');
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('never invents clear skies or precipitation totals for an incomplete station day', () => {
    const partial = memories.map(m => weatherAt(m)).find(w => w && w.code < 0 && w.cloudCoverPct == null);
    expect(partial?.label).toBe('Sky unknown');
    expect(weatherScenePreset(partial ?? null)?.cloudCover).toBe(0);
    const incomplete = memories.map(m => weatherAt(m)).find(w => w?.day?.hours.some(h => h.precipitationMm === null));
    expect(incomplete?.day).toBeDefined();
    expect(incomplete?.day?.precipitationMm).toBeUndefined();
  });

  it('limits local attached records to their own hour and makes the lookup explicit', () => {
    const get = vi.fn();
    vi.stubGlobal('fetch', get);
    const saved = { ...privateStop, weather: { tempC: 12, code: 0 } };
    expect(weatherAt(saved)?.source).toBe('embedded');
    expect(weatherAt(saved, saved.timeMs + 3600000)).toBeNull();
    const html = renderToStaticMarkup(createElement(DayWeather, { memory: privateStop }));
    expect(html).toContain('Meteostat receives a nearby station ID and year');
    expect(html).toContain('Look up weather');
    expect(renderToStaticMarkup(createElement(DayWeather, { memory: privateStop, offline: true }))).toBe('');
    expect(get).not.toHaveBeenCalled();
  });

  it('reads by CSV header, ignores invalid dates and never treats a missing value as zero', () => {
    const series = parseStationCsv(['TEST1', 'Test', 0, 0, 'UTC'], 2021,
      'year,month,hour,day,prcp,temp,coco,wspd,cldc\n2021,2,11,28,,0,1,0,0\n2021,2,11,30,0,15,2,0,0');
    expect(series.hours).toEqual([[Date.UTC(2021, 1, 28, 11) / 3600000, 0, 1, 0, 0, null]]);
  });

  it('shares one approved station year, sends no location or URL and handles spring and fall calendar days', async () => {
    const day = Date.UTC(2024, 2, 10);
    const autumn = Date.UTC(2024, 10, 3);
    const lines = ['year,month,day,hour,temp,coco,prcp,temp_source'];
    for (const date of [day, autumn]) {
      for (let h = 0; h < 36; h++) {
        const t = new Date(date + h * 3600000);
        lines.push([2024, t.getUTCMonth() + 1, t.getUTCDate(), t.getUTCHours(), 2, 3, 1, 'ghcnh'].join(','));
      }
    }
    const fetch = vi.fn(async (url: string) => {
      if (url === '/weather-stations.json') return Response.json([['TEST5', 'Test station', 30, -90, 'America/Chicago', 2000, null]]);
      return new Response(gzipSync(lines.join('\n')));
    });
    vi.stubGlobal('fetch', fetch);
    const stop = { ...privateStop, lat: 30.01736, lon: -90.0291, timeMs: day + 10 * 3600000, weather: { tempC: 14, code: 0 } };
    expect(await Promise.all([lookUpWeather(stop), lookUpWeather(stop)])).toEqual([true, true]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenLastCalledWith('https://data.meteostat.net/hourly/2024/TEST5.csv.gz',
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
    expect(weatherAt(stop)).toMatchObject({ tempC: 14, code: 0, source: 'mixed', day: { precipitationMm: 23 } });
    const fall = weatherAt(stop, autumn + 13 * 3600000);
    expect(fall).toMatchObject({ tempC: 2, source: 'meteostat', day: { precipitationMm: 25 } });
    expect(fall?.day?.hours).toHaveLength(25);
  });
});
