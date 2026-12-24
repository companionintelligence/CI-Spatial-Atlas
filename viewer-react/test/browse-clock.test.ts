import { describe, expect, it } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { coordinatePlace, matchesMemory, mediaTitle, terms } from '../src/model/browse.js';
import { clockFace, clockStamp, clockTarget, daysWithMemories, solarShift } from '../src/model/clockPicker.js';
import { weatherScenePreset } from '../src/renderers/historicalAtmosphere.js';
import { particleField } from '../src/renderers/precipitation.js';
import { weatherFromMetadata } from '../src/memory/weather.js';

const first = Date.parse('2024-02-29T23:35:48Z');
const last = first + 3_600_000;
const memory = { timeMs: first, place: 'Reykjavík', tags: ['Kaffi'], narrative: 'A boat on the bay', title: '春' } as AtlasMemory;

describe('map and journal search', () => {
  it('matches a date, tags, caption, native script and an unaccented city together', () => {
    expect(matchesMemory(memory, terms('reykjavik, boat 2024-02-29 春 kaffi'))).toBe(true);
    expect(matchesMemory(memory, terms('Reykjavík London'))).toBe(false);
  });
  it('parses a pasted latitude and longitude locally', () => {
    expect(coordinatePlace('40.7484° N, 73.9857° W')).toMatchObject({ lat: 40.7484, lon: -73.9857 });
    expect(coordinatePlace('33.88S 151.20E')).toMatchObject({ lat: -33.88, lon: 151.2 });
    expect(coordinatePlace('0, 0')).toMatchObject({ lat: 0, lon: 0 });
    for (const invalid of ['2024-02-29','42nd Street','-33 S, 5 E', '90.1, 0', '45, -181']) {
      expect(coordinatePlace(invalid)).toBeNull();
    }
  });
  it('keeps authored titles and replaces only opaque filenames', () => {
    expect(mediaTitle('IMG_4242.jpg', 'Tokyo, Japan', false)).toBe('Photo · Tokyo');
    expect(mediaTitle('VID-20240814-1212.mp4', undefined, true)).toBe('Video');
    expect(mediaTitle('After the rain', 'Tokyo', false)).toBe('After the rain');
  });
});

describe('calendar navigation', () => {
  it('keeps the opening second in range and rejects calendar rollovers', () => {
    expect(clockTarget('2024-02-29T23:35', 0, first, last)).toBe(first);
    expect(clockTarget('2024-02-29T23:34', 0, first, last)).toBeNull();
    expect(clockTarget('2024-02-30T00:00', 0, first, last)).toBeNull();
    expect(clockTarget('2024-03-01T00:36', 0, first, last)).toBeNull();
  });
  it('groups by the displayed solar day and preserves exact instants', () => {
    const stops = [memory, { ...memory, timeMs: last }];
    expect(daysWithMemories(stops, 0).size).toBe(2);
    expect(daysWithMemories(stops, solarShift(15)).get('2024-03-01')).toEqual(stops);
    expect(clockStamp(first, solarShift(-30))).toBe('2024-02-29T21:35');
    expect(clockFace(first, solarShift(-30))).toMatchObject({ whenDate: 'Feb 29, 2024', whenTime: '9:35 PM' });
    expect(clockFace(first, 'UTC')).toMatchObject({ whenDate: 'Feb 29, 2024', whenTime: '11:35 PM' });
    expect(clockTarget('2024-03-01T01:00', solarShift(15), first, last)).toBe(Date.parse('2024-03-01T00:00Z'));
  });
});

describe('the day picker on a map with days and hours', () => {
  it('has a day without an hour on that day, whatever the clock of the open place says', () => {
    const at = (time: string, day?: string): AtlasMemory => ({ ...memory, timeMs: Date.parse(time), day, timeEstimated: !!day });
    const [airport, asakusa, kyoto, spring] = [at('2024-05-04T17:00:00Z'), at('2024-05-05T04:00:00Z', '2024-05-05'), at('2024-05-07T04:00:00Z', '2024-05-07'), at('2024-05-20T04:00:00Z', '2024-05')];
    const days = daysWithMemories([kyoto, airport, asakusa, spring], 'America/Los_Angeles');
    expect([...days]).toEqual([['2024-05-04', [airport]], ['2024-05-05', [asakusa]], ['2024-05-07', [kyoto]], ['2024-05-19', [spring]]]);
  });
});

describe('the day picker in the years of long ago and far ahead', () => {
  const pompeii = Date.parse('0079-08-24T12:00:00Z');
  const today = Date.parse('2024-05-01T12:00:00Z');
  it.each([['Europe/Rome', '0079-08-24T12:49'], [solarShift(15), '0079-08-24T13:00']])('goes there and back in %s', (shift, stamp) => {
    expect(clockStamp(pompeii, shift)).toBe(stamp);
    expect(clockTarget(stamp, shift, pompeii, today)).toBe(pompeii);
    expect(clockTarget('0079-08-23T12:00', shift, pompeii, today)).toBeNull();
    expect([...daysWithMemories([{ ...memory, timeMs: pompeii }], shift).keys()]).toEqual(['0079-08-24']);
  });

  it('also goes with the years that need a sign', () => {
    const [caesar, clock] = [Date.parse('-000044-03-15T12:00:00Z'), Date.parse('+012024-01-01T12:00:00Z')];
    const days = [caesar, today, clock].map((timeMs) => ({ ...memory, timeMs }));
    expect([...daysWithMemories(days, 0).keys()]).toEqual(['-000044-03-15', '2024-05-01', '+012024-01-01']);
    for (const time of ['0079-08-24T13:00', '2024-05-01T12:00', '2030-01-01T12:00']) {
      expect(clockTarget(time, 0, caesar, clock)).toBe(Date.parse(time + 'Z'));
    }
  });
});

describe('weather in the map and immersive views', () => {
  it('keeps illustrative weather identifiable and precipitation bounded and repeatable', () => {
    const weather = weatherFromMetadata({ code: 61, tempC: 5, illustrative: true, precipitationMm: 24, windSpeedKmh: 38 });
    expect(weather?.illustrative).toBe(true);
    const preset = weatherScenePreset(weather)!;
    const drops = particleField(preset, 4e6);
    expect(drops.length).toBeLessThanOrEqual(640);
    expect(drops).toEqual(particleField(preset, 4e6));
    expect(drops[0]!.drift).toBeGreaterThan(0);
    expect(particleField(preset, 0)).toHaveLength(0);
    const clear = weatherScenePreset(weatherFromMetadata({ code: 0, tempC: 16 }))!;
    expect(particleField(clear, 800_000)).toEqual([]);
    const snow = weatherScenePreset(weatherFromMetadata({ code: 71, tempC: -2 }))!;
    expect(particleField(snow, 800_000)[0]!.speed).toBeLessThan(drops[0]!.speed);
  });
});
