import { describe, expect, it } from 'vitest';
import { EARTH_RADIUS_METRES } from '../src/location/logic.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { activeLeg, travelLegs, travelPoint } from '../src/story/travel.js';

const HOUR = 3_600_000;
const stop = (id: string, kmEast: number, hours: number, fields?: Partial<AtlasMemory>): AtlasMemory => ({
  id, title: id, timeMs: hours * HOUR,
  lat: 0, lon: kmEast * 1000 / EARTH_RADIUS_METRES * 180 / Math.PI,
  whenDate: '', whenTime: '', tod: 'day', gradient: '', ...fields,
});

describe('travel estimates', () => {
  it.each([
    [1, 0.25, 'walk'],
    [5, 0.33, 'bike'],
    [50, 1, 'motor'],
    [800, 1.5, 'flight'],
    [8, 1, 'unknown'], // running, cycling, traffic or a long pause
    [50, 0.2, 'unknown'], // too short to infer air travel
    [0.04, 0.1, 'stay'],
    [1, 5, 'gap'],
    [250, 18, 'gap'],
    [5500, 0.5, 'invalid'],
  ] as const)('classifies %d km in %d h as %s', (km, hours, mode) => {
    const [leg] = travelLegs([stop('a', 0, 0), stop('b', km, hours)]);
    expect(leg!.distanceKm).toBeCloseTo(km, 6);
    expect(leg!.minimumKmh).toBeCloseTo(km / hours, 6);
    expect(leg!.mode).toBe(mode);
    const mid = hours * HOUR / 2;
    expect(activeLeg([leg!], mid)).toBe(leg);
    const point = travelPoint(leg!, mid);
    if (['stay', 'gap', 'invalid'].includes(mode)) expect(point).toBeUndefined();
    else expect(point?.lon).toBeCloseTo(leg!.to.lon! / 2, 6);
  });

  it('sorts without mutation, subtracts known dwell and switches exactly at a shared stop', () => {
    const a = stop('a', 0, 0, { durationMinutes: 45 });
    const b = stop('b', 4, 1);
    const c = stop('c', 44, 2);
    const memories = Object.freeze([b, c, a]);
    const legs = travelLegs(memories);
    expect(legs.map(l => l.from.id)).toEqual(['a', 'b']);
    expect(legs[0]).toMatchObject({ startMs: 0.75 * HOUR, mode: 'bike' });
    expect(legs[0]!.minimumKmh).toBeCloseTo(16);
    expect(activeLeg(legs, -1)).toBeUndefined();
    expect(activeLeg(legs, 0.5 * HOUR)).toBeUndefined();
    expect(activeLeg(legs, 0.75 * HOUR)).toBe(legs[0]);
    expect(activeLeg(legs, HOUR)).toBe(legs[1]);
    expect(activeLeg(legs, 2 * HOUR)).toBeUndefined();
    expect(activeLeg(legs, NaN)).toBeUndefined();
    expect(travelPoint(legs[0]!, 0.5 * HOUR)).toBeUndefined();
    expect(travelPoint(legs[0]!, HOUR + 1)).toBeUndefined();
    expect(travelPoint(legs[0]!, NaN)).toBeUndefined();
  });

  it('never animates a duration conflict, simultaneous observations or a synthetic timestamp', () => {
    const dest = stop('b', 4, 1);
    for (const change of [{ durationMinutes: 61 }, { durationMinutes: -1 }, { durationMinutes: NaN },
      { durationMinutes: 60 }, { timeEstimated: true }]) {
      const legs = travelLegs([stop('a', 0, 0, change), dest]);
      expect(activeLeg(legs, HOUR / 2)).toMatchObject({ mode: 'invalid', minimumKmh: null });
      expect(travelPoint(legs[0]!, HOUR / 2)).toBeUndefined();
    }
    const simultaneous = travelLegs([stop('a', 0, 1), dest]);
    expect(simultaneous[0]).toMatchObject({ mode: 'invalid', minimumKmh: null });
    expect(activeLeg(simultaneous, HOUR)).toBeUndefined();
    expect(travelLegs([stop('a', 0, 0), { ...dest, timeEstimated: true }])[0]!.mode).toBe('invalid');
  });

  it('does not bridge a dated stop that has no valid position', () => {
    const a = stop('a', 1, 0);
    const c = stop('c', 2, 2);
    const d = stop('d', 7, 3);
    for (const lon of [undefined, Infinity, NaN, 181]) {
      const legs = travelLegs([a, stop('b', 0, 1, { lon }), c, d]);
      expect(legs).toHaveLength(1);
      expect(legs[0]!.from).toBe(c);
      expect(activeLeg(legs, HOUR)).toBeUndefined();
    }
    expect(travelLegs([a, stop('b', 0, NaN)])).toEqual([]);
    expect(travelLegs([])).toEqual([]);
  });

  it('uses the short, poleward arc across the date line, preserving the exact endpoints', () => {
    const [leg] = travelLegs([
      stop('a', 0, 0, { lat: 45, lon: 170 }),
      stop('b', 0, 2, { lat: 45, lon: -170 }),
    ]);
    expect(leg!.mode).toBe('flight');
    expect(travelPoint(leg!, 0)).toEqual({ lat: 45, lon: 170 });
    expect(travelPoint(leg!, 2 * HOUR)).toEqual({ lat: 45, lon: -170 });
    const mid = travelPoint(leg!, HOUR)!;
    expect(Math.abs(mid.lon)).toBeCloseTo(180);
    expect(mid.lat).toBeGreaterThan(45);
  });
});
