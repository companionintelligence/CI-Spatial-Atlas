import { afterEach, describe, it, expect } from 'vitest';
import {
  dayOnly, dayOnlyName, detectFormat, instantMs, loadStory, resolveInstant, storyEntities, timelineBounds, wallTime, type Story,
} from '../src/index.js';
import atlas from './fixtures/atlas-story.json';
import scrapbook from './fixtures/earth2-scrapbook.json';

describe('detectFormat', () => {
  it('identifies both legacy shapes and rejects noise', () => {
    expect(detectFormat(atlas)).toBe('atlas');
    expect(detectFormat(scrapbook)).toBe('scrapbook');
    expect(detectFormat({})).toBe('unknown');
    expect(detectFormat(null)).toBe('unknown');
  });
});

describe('loadStory — backward compatibility', () => {
  it('loads a legacy Companion-Atlas Story and projects media into entities', () => {
    const s = loadStory(atlas);
    expect(s.schema).toBe('companion.atlas/story@1');
    expect(s.media?.length).toBe(3);
    expect(s.scenes.length).toBe(3);
    // reykjavik(photo) + accra(video + splat) + singapore(photo + tileset) = 5
    const ents = storyEntities(s);
    expect(ents.length).toBe(5);
    expect(ents.map((e) => e.type).sort()).toEqual(['photo', 'photo', 'splat', 'tileset', 'video']);
  });

  it('loads a legacy CI-Earth-2 Scrapbook and normalizes its vocabulary', () => {
    const s = loadStory(scrapbook);
    expect(s.schema).toBe('companion.atlas/story@1');
    expect(s.items?.length).toBe(5);
    expect(s.scenes.length).toBe(3);
    // timeline.end → canonical timeline.stop
    expect(timelineBounds(s).stop).toBe('2026-05-10T20:00:00Z');
    // scene.caption → scene.narrative
    expect(s.scenes[0].narrative).toMatch(/landed Saturday/);
    // {lon,lat} camera → { location: { lat, lon } }
    expect(s.scenes[0].camera?.location?.lat).toBeCloseTo(38.7077, 3);
    expect(s.scenes[0].camera?.location?.lon).toBeCloseTo(-9.1366, 3);
  });

  it('rejects invalid documents', () => {
    expect(() => loadStory({})).toThrow(/Unrecognized/);
    expect(() =>
      loadStory({
        schema: 'companion.atlas/story@1',
        id: 'x',
        title: 'y',
        timeline: { start: '2026-01-01T00:00:00Z' }, // no stop/end
        scenes: [],
        media: [{ id: 'm', kind: 'image', uri: 'u' }],
      }),
    ).toThrow(/timeline/);
  });

  it('loads a legacy Atlas story with NO timeline and derives the clock window', () => {
    const noTimeline: Record<string, unknown> = { ...(atlas as Record<string, unknown>) };
    delete noTimeline.timeline;
    const s = loadStory(noTimeline);
    expect(s.timeline).toBeUndefined();
    // derived from media capturedAt / scene times: 08:00 .. 09:10
    const b = timelineBounds(s);
    expect(b.start).toBe('2026-03-14T08:00:00.000Z');
    expect(b.stop).toBe('2026-03-14T09:10:00.000Z');
  });

  it('derives the window of a track with more points than one call may have arguments', () => {
    const start = Date.parse('2026-03-14T08:00:00Z');
    const path = Array.from({ length: 600_000 }, (_, i) => (
      { time: new Date(start + i * 1000).toISOString(), position: { lat: 46, lon: 8 } }));
    const tour = { ...loadStory(atlas), timeline: undefined, media: [], scenes: [], items: [{ id: 'tour', type: 'track' as const, path }] };
    expect(timelineBounds(tour)).toEqual({ start: path[0].time, stop: path.at(-1)!.time });
  }, 60_000);
});

const NO_DATE = [
  '0001-01-01', '0001-01-01T00:00:00Z', '0001-01-01T00:00:00', '0001-01-01T00:00:00+02:00', '0000-00-00', '0000-00-00 00:00:00',
  '0000-01-01', '-0001-11-30', '-000001-11-30T00:00:00.000Z', '9999-12-31T23:59:59.9999999Z', '+275760-09-13', '+275760-09-13T00:00:00.000Z',
];

afterEach(() => { delete process.env.TZ; });

describe('dates in a story', () => {
  const name = (text: string) => dayOnlyName(dayOnly(text)!);
  const dayAt = (ms: number, timeZone: string) =>
    new Intl.DateTimeFormat('en-US', { timeZone, dateStyle: 'medium' }).format(ms);

  it('reads a day, a month and a year without an hour, and every year of the calendar', () => {
    expect(['2024-05-01', '2024-05', '2024'].map(name)).toEqual(['May 1, 2024', 'May 2024', '2024']);
    expect(['1066-10-14', '0079-08-24', '0476', '-0044-03-15', '-000044-03-15', '+012024-01-01'].map(name)).toEqual(
      ['Oct 14, 1066', 'Aug 24, 79', '476', 'Mar 15, 45 BC', 'Mar 15, 45 BC', 'Jan 1, 12024']);
    expect(dayOnly('2024-05-01T18:00:00Z')).toBeUndefined();
    expect(['2024-05-01Z', '2024-05-01+09:00', '2024-05-08:00', '2024Z'].map((text) => dayOnly(text)?.text)).toEqual(
      ['2024-05-01', '2024-05-01', '2024-05', '2024']);
    expect(resolveInstant({ start: '0079-08-24T13:00:00Z' })).toBe(Date.parse('0079-08-24T13:00:00Z'));
  });

  it('takes what a program writes for "no date" as none', () => {
    for (const text of NO_DATE) expect([text, resolveInstant(text), dayOnly(text)]).toEqual([text, Infinity, undefined]);
  });

  it('reads a time without a time zone as the same moment for everyone', () => {
    const texts = ['2024-05-01T10:00', '2024-05-01T10:00:00.000', '2024-05-01 10:00:00'];
    for (const zone of ['America/Los_Angeles', 'Asia/Tokyo', 'UTC']) {
      process.env.TZ = zone;
      expect([zone, ...texts.map(instantMs)]).toEqual([zone, ...texts.map(() => Date.parse('2024-05-01T10:00:00Z'))]);
      expect([zone, ...texts.map(wallTime)]).toEqual([zone, ...texts.map(() => Date.parse('2024-05-01T10:00:00Z'))]);
      expect([zone, instantMs('-0044-03-15T10:00')]).toEqual([zone, Date.parse('-000044-03-15T10:00:00Z')]);
    }
    expect(['2024-05-01T10:00:00Z', '2024-05-01T10:00:00+02:00', '2024-05-01', '0001-01-01T00:00:00', 'Tuesday'].map(wallTime))
      .toEqual(Array(5).fill(undefined));
  });

  it('puts a day without an hour on that day, wherever it was', () => {
    for (const [lon, zone] of [
      [-157.9, 'Pacific/Honolulu'], [-118.2, 'America/Los_Angeles'], [-43.2, 'America/Sao_Paulo'], [-0.1, 'Europe/London'],
      [51.4, 'Asia/Tehran'], [77.2, 'Asia/Kolkata'], [139.7, 'Asia/Tokyo'], [174.8, 'Pacific/Auckland'], [undefined, 'UTC'],
    ] as const) {
      expect([zone, dayAt(resolveInstant('2024-01-01', lon), zone)]).toEqual([zone, 'Jan 1, 2024']);
      expect([zone, dayAt(resolveInstant({ at: '2024-07-04' }, lon), zone)]).toEqual([zone, 'Jul 4, 2024']);
    }
  });
});

describe('the time range of a story', () => {
  const story = (timeline: Story['timeline'], ...times: string[]): Story => loadStory({
    schema: 'companion.atlas/story@1', id: 's', title: 'S', timeline, createdAt: '2026-01-01T00:00:00Z',
    items: times.map((time, i) => ({ id: `p${i}`, type: 'marker', position: { lat: 34, lon: -118 }, time })), scenes: [],
  });

  it('holds the whole of a day that it names without an hour, and nothing else', () => {
    const days = { start: '2024-05-01', stop: '2024-05-10' };
    expect(timelineBounds(story(days, '2019-01-01T00:00:00Z', '2024-05-01', '2024-05-10', '2024-05-11T05:00:00Z', '2026-01-01T00:00:00Z')))
      .toEqual({ start: '2024-05-01T11:00:00.000Z', stop: '2024-05-11T05:00:00.000Z' });
    expect(timelineBounds(story({ start: '1939', stop: '1945' }, '1945-05-08T12:00:00Z')).stop).toBe('1945-05-08T12:00:00.000Z');
    // The places of the days around it have no hour either, and are not on it.
    const around = ['2024-04', '2024-04-30', '2024-05-02', '2024-05-10', '2024-05-11'];
    expect(timelineBounds(story(days, ...around))).toEqual({ start: '2024-05-01T11:00:00.000Z', stop: '2024-05-10T18:00:00.000Z' });
    expect(timelineBounds(story({ start: '2024-02', stop: '2024-02' }, '2024-01-31', '2024-02-29', '2024-03-01')))
      .toEqual({ start: '2024-02-01T11:00:00.000Z', stop: '2024-02-29T18:00:00.000Z' });
    const midnight = { start: '2024-05-01T00:00:00Z', stop: '2024-05-10T00:00:00Z' };
    expect(timelineBounds(story(midnight, '2024-05-10', '2024-05-11'))).toEqual({ ...midnight, stop: '2024-05-10T18:00:00.000Z' });
    // An exact end is one, also at midnight.
    expect(timelineBounds(story(midnight, '2024-05-10T19:30:00Z'))).toEqual(midnight);
  });

  it('has its own hours when it names them without a time zone', () => {
    process.env.TZ = 'America/Los_Angeles';
    const hours = { start: '2024-05-01T09:00:00', stop: '2024-05-01 18:00' };
    expect(timelineBounds(story(hours, '2024-05-01T12:00:00Z')))
      .toEqual({ start: '2024-05-01T09:00:00.000Z', stop: '2024-05-01T18:00:00.000Z' });
  });

  it('comes from what is on the map where the story ends before it begins', () => {
    const times = ['2026-07-01T01:00:00Z', '2026-07-01T05:00:00Z', '2026-06-30T23:00:00Z'];
    expect(timelineBounds(story({ start: '2026-07-01T01:00:00Z', stop: '2026-06-30T23:00:00Z', multiplier: 600 }, ...times)))
      .toEqual({ start: '2026-06-30T23:00:00.000Z', stop: '2026-07-01T05:00:00.000Z' });
    expect(timelineBounds(story({ start: '2026-07', stop: '2026-06' }))).toEqual({ start: '2026-01-01T00:00:00Z', stop: '2026-01-01T00:00:00Z' });
  });

  it('comes from what is on the map where the story has no real date', () => {
    const range = { start: '2024-05-01T18:00:00.000Z', stop: '2024-05-03T10:00:00.000Z' };
    const times = ['2024-05-01', '0001-01-01T00:00:00Z', '2024-05-03T10:00:00Z'];
    expect(timelineBounds(story(undefined, ...times))).toEqual(range);
    expect(timelineBounds(story({ start: '0001-01-01T00:00:00Z', stop: '2024-05-04T00:00:00Z' }, ...times)))
      .toEqual({ ...range, stop: '2024-05-04T00:00:00Z' });
    const zero = '0001-01-01T00:00:00Z';
    const empty = story({ start: zero, stop: zero });
    expect(timelineBounds(empty).start).toBe('2026-01-01T00:00:00Z');
    expect(timelineBounds({ ...empty, createdAt: zero, updatedAt: '2026-02-01T00:00:00Z' }).start).toBe('2026-02-01T00:00:00Z');
    expect(timelineBounds({ ...empty, createdAt: zero }).start).toBe('1970-01-01T00:00:00.000Z');
    // The same with places on it, and then it is day there.
    expect(timelineBounds(story(undefined, zero))).toEqual({ start: '2026-01-01T18:00:00.000Z', stop: '2026-01-01T18:00:00.000Z' });
    const slide = { id: 'a', camera: { location: { lat: 35.7, lon: 139.7 } } };
    expect(timelineBounds({ ...empty, scenes: [slide] }).start).toBe('2026-01-01T04:00:00.000Z');
  });
});
