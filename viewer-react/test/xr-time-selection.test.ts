import { describe, expect, it } from 'vitest';
import { memoriesInWindow, MEMORY_WINDOW_MS } from '../src/renderers/xr/skyTime.js';
import { resetHistoricalTime, timeCountLabel, timeForMemory } from '../src/renderers/xr/timeSelection.js';

const DAY = 86_400_000;
const WINDOW_DAYS = Math.round(MEMORY_WINDOW_MS / DAY);
const span = { startMs: 0, stopMs: 500 * DAY };
const archive = [{ timeMs: 10 * DAY }, { timeMs: 365 * DAY }, { timeMs: 370 * DAY }];

describe('historical memory selection', () => {
  it('moves the active sky to the chosen memory and narrows the visible pins', () => {
    const chosen = timeForMemory(365 * DAY, span);
    expect(chosen).toEqual({ instantMs: 365 * DAY, filtered: true });
    expect(memoriesInWindow(archive, chosen.instantMs, MEMORY_WINDOW_MS)).toEqual(archive.slice(1));
    expect(timeCountLabel(chosen.filtered, 2, archive.length, WINDOW_DAYS)).toBe('2 memories within ±30 days');
  });

  it('bounds a selected memory to its story and resets to the full archive', () => {
    expect(timeForMemory(800 * DAY, span).instantMs).toBe(span.stopMs);
    expect(resetHistoricalTime(span)).toEqual({ instantMs: span.startMs, filtered: false });
    expect(timeCountLabel(false, archive.length, archive.length, WINDOW_DAYS)).toBe('All 3 memories visible');
  });
});
