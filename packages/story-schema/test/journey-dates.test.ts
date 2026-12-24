import { describe, expect, it } from 'vitest';
import {
  buildScrapbookStory, createEventInputFromStory, curateJourney, journeyTitle, resolveInstant, timelineBounds,
  type ScrapbookEntry, type Story,
} from '../src/index.js';

/** A place that has only a date, as the viewer hands it over. */
const entry = (id: string, day: string): ScrapbookEntry =>
  ({ id, title: id, lat: 1, lon: 1, day, timeEstimated: true, timeMs: resolveInstant(day, 1) });

describe('a journey title says no more than was written', () => {
  it.each([
    [['1926', '1926'], 'a → b · 1926'],
    [['1926', '1928'], 'a → b · 1926–1928'],
    [['1927-03', '1927-03'], 'a → b · Mar 1927'],
    [['1927-03', '1927-05'], 'a → b · Mar 1927–May 1927'],
    [['1923-03-02', '1926'], 'a → b · Mar 2, 1923–1926'],
    [['1923-03-02', '1923-03-19'], 'a → b · Mar 2–19, 1923'],
    [['-000043', '0079-08-24'], 'a → b · 44 BC–Aug 24, 79'],
  ])('%j', ([first, last], title) => {
    expect(journeyTitle([entry('a', first!), entry('b', last!)])).toBe(title);
  });
});

describe('a journey of places with no dates', () => {
  const undated: ScrapbookEntry = { id: 'a', title: 'a', lat: 1, lon: 1, timeMs: Date.parse('2026-01-01'), undated: true };

  it('is not saved as 1970', () => {
    expect(createEventInputFromStory(buildScrapbookStory([undated])).startTime.slice(0, 4)).not.toBe('1970');
  });

  it('gets no date of its own', () => {
    const story = curateJourney([{ ...undated, timeEstimated: true, media: { url: 'https://srv/a.jpg' } }]);
    expect([story.title, story.timeline, story.scenes[0]!.time, story.scenes[0]!.timeEstimated, story.media![0]!.capturedAt])
      .toEqual(['a', undefined, undefined, undefined, undefined]);
    expect(story.scenes[0]!.narrative).toBe('Stop 1 of 1.');
  });
});

describe('a journey with a place that has no date', () => {
  // It stands at the clock's last moment, as the latest dated stop does.
  const last = Date.parse('2026-05-01T13:00:00Z');
  const stops: ScrapbookEntry[] = [
    { id: 'chicago', title: 'Chicago', lat: 41.88, lon: -87.63, timeMs: last - 4 * 3_600_000 },
    { id: 'flat', title: 'Apartment', lat: 40.72, lon: -74, timeMs: last, undated: true },
    { id: 'york', title: 'New York', lat: 40.71, lon: -74, timeMs: last },
  ];

  it.each([['saved', buildScrapbookStory], ['drafted', curateJourney]] as const)('lists it after the dated ones when %s', (_name, build) => {
    expect(build(stops).scenes.map((s) => s.title)).toEqual(['Chicago', 'New York', 'Apartment']);
  });

  it('is named after the dated ones', () => {
    expect(journeyTitle(stops)).toBe('Chicago → New York · May 1, 2026');
  });
});

describe('a very large recording', () => {
  it('still has bounds', () => {
    const base: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [] };
    const path = Array.from({ length: 200_000 }, (_, i) => ({ lat: 1, lon: 1, time: new Date(i * 1000).toISOString() }));
    expect(timelineBounds({ ...base, items: [{ id: 't', type: 'track', path }] }).stop)
      .toBe(new Date(199_999_000).toISOString());
  });
});
