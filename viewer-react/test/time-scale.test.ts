import { describe, expect, it } from 'vitest';
import { groupStops, rulerLabels, seekAt, stepTime, timeStops, type Stop } from '../src/ui/timeScale.js';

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

  it('names the years of a long history, back before the year 1', () => {
    const labels = (...days: string[]) => {
      const times = days.map((day) => Date.parse(`${day}T12:00:00Z`));
      const along = times.map((timeMs, i) => ({ id: String(i), title: '', timeMs }));
      return rulerLabels(along, times[0]!, times.at(-1)!, 600, times, 'Europe/Rome').map((mark) => mark.label);
    };
    expect(labels('-000044-03-15', '0079-08-24', '0800-12-25', '1492-10-12', '2024-05-01')).toEqual(['45 BC', '79', '800', '1492', '2024']);
    expect(labels('0079-08-24', '0081-09-13')).toEqual(['Aug 79', 'Sep 81']);
    for (const [start, stop] of [[-8.64e15, 8.64e15], [8.64e15 - 60_000, 8.64e15]] as const) {
      expect(rulerLabels([], start, stop, 600, undefined, 'Asia/Tokyo').map((mark) => mark.label).join()).not.toContain('NaN');
    }
  });

  it('shows no hours where the places only have a day', () => {
    const days = stops.map((stop, i) => ({ ...stop, timeMs: first + i * 86_400_000, timeEstimated: true }));
    expect(rulerLabels(days, first, days[2]!.timeMs, 600).map(m => m.label)).toEqual(['Mar 14', 'Mar 15', 'Mar 16']);
  });

  it('has the day that a place without an hour has on its card, whichever place is open', () => {
    const day = (id: string, date: string, hour: number): Stop =>
      ({ id, title: id, day: date, timeEstimated: true, timeMs: Date.parse(date) + hour * 3_600_000 });
    // Where Atlas puts a day in San Francisco, Rome and Tokyo.
    const trip = [day('bridge', '2024-05-01', 18), day('forum', '2024-05-02', 11), day('tower', '2024-05-03', 4)];
    const labels = (along: Stop[], zone?: string) =>
      rulerLabels(along, along[0]!.timeMs, along.at(-1)!.timeMs, 600, undefined, zone).map((mark) => mark.label);
    for (const zone of ['America/Los_Angeles', 'Europe/Rome', 'Asia/Tokyo', undefined]) {
      expect(labels(trip, zone)).toEqual(['May 1', 'May 2', 'May 3']);
      expect(labels([day('eve', '2023-12-31', 18), day('spring', '2025-03-01', 4)], zone)).toEqual(['Dec 2023', 'Mar 2025']);
    }
    // The hour of one place does not give the others one.
    const dinner = { id: 'dinner', title: 'Dinner', timeMs: Date.parse('2024-05-03T19:00:00Z') };
    expect(labels([...trip.slice(0, 2), dinner], 'Europe/Rome')).toEqual(['May 1', 'May 2', 'May 3 · 9:00 PM']);
  });

  it('leaves out the time zone where it would run into the last label', () => {
    const labels = (width: number) => rulerLabels([], first, first + 3 * 86_400_000, width).map(m => m.label);
    expect(labels(290)).toEqual(['Mar 14 · 8:00 AM UTC', 'Mar 17 · 8:00 AM']);
    expect(labels(230)).toEqual(['Mar 14 · 8:00 AM', 'Mar 17 · 8:00 AM']);
    expect(labels(165)).toEqual(['Mar 14 · 8:00 AM UTC']);
  });
});
