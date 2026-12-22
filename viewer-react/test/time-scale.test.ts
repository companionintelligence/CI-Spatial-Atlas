import { describe, expect, it } from 'vitest';
import { groupStops, rulerLabels, seekAt, stepTime, timeStops } from '../src/ui/timeScale.js';

const first = Date.parse('2026-03-14T08:00:00Z');
const middle = first + 35 * 60_000;
const last = first + 70 * 60_000;
const stops = [first, middle, last].map((timeMs, i) => ({ id: String(i), title: 'Stop ' + i, timeMs }));

describe('Journey time controls', () => {
  it('fine steps stay within an afternoon, page steps advance it, and both clamp to the story', () => {
    const next = stepTime('ArrowRight', first, first, last)!;
    expect(next).toBeGreaterThan(first);
    expect(next).toBeLessThan(middle);
    expect(stepTime('ArrowLeft', next, first, last)).toBe(first);
    expect(stepTime('PageUp', first, first, last)).toBeGreaterThan(next);
    expect(stepTime('PageDown', next, first, last)).toBe(first);
    expect(stepTime('End', first, first, last)).toBe(last);
    expect(stepTime('ArrowRight', last, first, last)).toBe(last);
  });

  it('a near tap lands exactly on the stop, a deliberate offset reaches a time in between', () => {
    expect(seekAt(stops, first, last, 96, 200, 14)).toEqual({ ms: middle, index: 1 });
    expect(seekAt(stops, first, last, 96, 200, 0).ms).toBeLessThan(middle);
    expect(seekAt(stops, first, last, -30, 200, 14).ms).toBe(first);
    expect(seekAt(stops, first, last, 235, 200, 14).ms).toBe(last);
    expect(seekAt([], first, last, 100, 200, 14)).toEqual({ ms: middle, index: -1 });
  });

  it('orders simultaneous photos stably and folds dense stops into visible markers on real dates', () => {
    const input = [stops[2], stops[1], { ...stops[1], id: 'b' }, stops[0], { ...stops[0], timeMs: first - 1 }];
    const sorted = timeStops(input, first, last);
    expect(sorted.map(m => m.id)).toEqual(['0', '1', 'b', '2']);
    expect(groupStops(sorted, first, last, 200)).toEqual([
      { fraction: 0, count: 1 },
      { fraction: .5, count: 2 },
      { fraction: 1, count: 1 },
    ]);
  });

  it('labels sparse stops at their real positions, and thins the axis for small screens', () => {
    const labels = rulerLabels(stops, first, last, 650);
    expect(labels[1]).toEqual({ fraction: .5, label: '8:35 AM' });
    expect(rulerLabels(stops, first, last, 200).map(m => m.fraction)).toEqual([0, 1]);
    expect(rulerLabels(stops, first, first, 600)).toEqual([]);
  });

  it('leaves out the time zone where it would run into the last label', () => {
    const labels = (width: number) => rulerLabels([], first, first + 3 * 86_400_000, width).map(m => m.label);
    expect(labels(290)).toEqual(['Mar 14 · 8:00 AM UTC', 'Mar 17 · 8:00 AM']);
    expect(labels(230)).toEqual(['Mar 14 · 8:00 AM', 'Mar 17 · 8:00 AM']);
    expect(labels(165)).toEqual(['Mar 14 · 8:00 AM UTC']);
  });
});
