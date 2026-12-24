import { describe, expect, it } from 'vitest';
import { advanceStoryTime, storyFraction, storyPlaybackDuration, storyStops, storyTimeAt } from '../src/model/storyClock.js';
import { groupStops, seekAt, timeStops } from '../src/ui/timeScale.js';
import { localHandoffScope } from '../src/story/localHandoff.js';
import type { Story } from '@companion-atlas/story';

const start = Date.UTC(2025, 0, 1);
const short = start + 6 * 60_000;
const end = start + 93 * 86_400_000;
const times = [start, short, end];

describe('scrapbook time scale', () => {
  it('keeps short legs visible beside a long time gap', () => {
    expect(storyStops([NaN, end, short, start, start, Infinity])).toEqual(times);
    expect(storyPlaybackDuration(times.length)).toBe(12_000);
    expect(storyFraction(times, short)).toBe(0.5);
    expect(storyTimeAt(times, 0.25)).toBe(start + 180_000);
    expect(storyTimeAt(times, 0.75)).toBe((short + end) / 2);
  });

  it('lets playback reverse or hit an exact endpoint and never wraps by accident', () => {
    expect(advanceStoryTime(times, short, -0.25)).toBe(start + 180_000);
    expect(advanceStoryTime(times, start, 1.1)).toBe(end);
    expect(advanceStoryTime(times, end, -2)).toBe(start);
    for (const ms of [...times, short - 77, short + 2345, end - 100]) {
      expect(Math.round(storyTimeAt(times, storyFraction(times, ms)))).toBe(ms);
    }
  });

  it('has no motion for one or no observations', () => {
    expect(advanceStoryTime([], start, 0.3)).toBe(start);
    expect(advanceStoryTime([start], end, -0.3)).toBe(start);
    expect(storyFraction([start], end)).toBe(0);
  });

  it('uses the same coordinates for mobile taps, snap points and markers', () => {
    const stops = timeStops(times.map((timeMs, i) => ({ timeMs, id: String(i), title: String(i) })), start, end);
    expect(groupStops(stops, start, end, 200, times).map(dot => dot.fraction)).toEqual([0, 0.5, 1]);
    expect(seekAt(stops, start, end, 50, 200, 14, times)).toEqual({ ms: start + 180_000, index: -1 });
    expect(seekAt(stops, start, end, 108, 200, 14, times)).toEqual({ ms: short, index: 1 });
    expect(seekAt(stops, start, end, 100, 200, 14).ms).toBe((start + end) / 2);
  });

  it('isolates XR handoffs and drafts from different Memory servers without retaining their addresses', () => {
    const base = { id: 'companion-memory' } as Story;
    const scope = (url: string) => localHandoffScope(base, 'memory', { url });
    const first = scope('https://a.example/api');
    expect(first).not.toEqual(scope('https://b.example/api'));
    expect(first).not.toContain('a.example');
  });
});
