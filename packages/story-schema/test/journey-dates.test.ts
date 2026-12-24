import { describe, expect, it } from 'vitest';
import {
  buildScrapbookStory, createEventInputFromStory, curateJourney, journeyTitle, loadStory, storyToCzml, timelineBounds,
  type ScrapbookEntry, type Story,
} from '../src/index.js';

const entry = (id: string, dateText: string, extra: Partial<ScrapbookEntry> = {}): ScrapbookEntry => ({
  id, title: id, lat: 1, lon: 1, dateText,
  // As the viewer places a date alone: on that same day.
  timeMs: Date.parse((dateText.length === 4 ? dateText + '-01-01' : dateText.length === 7 ? dateText + '-01' : dateText) + 'T12:00:00Z'),
  ...extra,
});

describe('a journey title says no more than was written', () => {
  it.each([
    [['1926', '1926'], 'a → b · 1926'],
    [['1926', '1928'], 'a → b · 1926–1928'],
    [['1927-03', '1927-03'], 'a → b · Mar 1927'],
    [['1927-03', '1927-05'], 'a → b · Mar 1927–May 1927'],
    [['1923-03-02', '1926'], 'a → b · Mar 2, 1923–1926'],
    [['1923-03-02', '1923-03-19'], 'a → b · Mar 2–19, 1923'],
  ])('%j', ([first, last], title) => {
    expect(journeyTitle([entry('a', first!), entry('b', last!)])).toBe(title);
  });
});

describe('a journey of places with no dates', () => {
  it('is not saved as 1970', () => {
    const undated = [entry('a', '2026-01-01', { dateText: undefined, undated: true })];
    const story = buildScrapbookStory(undated);
    expect(createEventInputFromStory(story).startTime.slice(0, 4)).not.toBe('1970');
  });
});

const base: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [] };

describe('a journey with a place that has no date', () => {
  // It is parked on the clock's last instant, which the latest dated stop shares.
  const last = Date.parse('2026-05-01T13:00:00Z');
  const stops: ScrapbookEntry[] = [
    { id: 'chicago', title: 'Chicago', lat: 41.88, lon: -87.63, timeMs: last - 4 * 3_600_000 },
    { id: 'flat', title: 'Apartment', lat: 40.72, lon: -74, timeMs: last, undated: true },
    { id: 'york', title: 'New York', lat: 40.71, lon: -74, timeMs: last },
  ];

  it.each([['saved', buildScrapbookStory], ['drafted', curateJourney]] as const)('lists it after the dated ones when %s', (_name, build) => {
    expect(build(stops).scenes.map((s) => s.title)).toEqual(['Chicago', 'New York', 'Apartment']);
  });
});

describe('a very large recording', () => {
  it('still has bounds', () => {
    const path = Array.from({ length: 200_000 }, (_, i) => ({ lat: 1, lon: 1, time: new Date(i * 1000).toISOString() }));
    expect(timelineBounds({ ...base, items: [{ id: 't', type: 'track', path }] }).stop)
      .toBe(new Date(199_999_000).toISOString());
  });
});

describe('the globe clock', () => {
  const story = loadStory({
    ...base,
    items: [
      { id: 'road', type: 'line', positions: [{ lat: 1, lon: 1 }, { lat: 2, lon: 2 }] },
      { id: 'pin', type: 'marker', position: { lat: 35, lon: 139 }, time: { at: '2026-01-01T09:00:00' } },
    ],
  });
  const clock = { start: '2026-01-01T00:00:00.000Z', stop: '2026-01-02T00:00:00.000Z' };
  const { czml } = storyToCzml(story, { clock, instant: (value) => value + 'Z' });
  const packet = (id: string) => czml.find((p) => p.id === id)!;

  it('is the one the caller shows', () => {
    expect((packet('document').clock as { interval: string }).interval).toBe(`${clock.start}/${clock.stop}`);
  });

  it('reads times as the caller does', () => {
    expect(packet('pin').availability).toBe(`2026-01-01T09:00:00.000Z/${clock.stop}`);
  });

  it('never hides something that has no time', () => {
    expect(packet('road').availability).toBeUndefined();
  });
});
