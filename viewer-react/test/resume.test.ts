import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import {
  adjacentMemory, awayFrom, latestLocated, linkedMoment, readView, rememberView, resumeKey, setXRVisit, xrVisit, type ResumePoint,
} from '../src/story/resume.js';

function memory(id: string, timeMs: number, lat = 35.6895, lon = 139.6917): AtlasMemory {
  return { id, timeMs, lat, lon, title: id, tod: 'day', whenDate: '', whenTime: '', gradient: '' };
}
const first = memory('first', 1000);
const last = memory('last', 3000);
const duplicate = memory('same instant', 3000, 48.8566, 2.3522);
const outside = memory('invalid coordinates', 4000, 100, -193);

describe('navigating located history', () => {
  it('keeps either photo in a burst across XR handoffs without exposing an ID', () => {
    const params = new URLSearchParams('t=3000');
    for (const shot of [last, duplicate]) {
      setXRVisit(params, [first, last, duplicate], shot.id);
      expect(params.toString()).toMatch(/^t=3000&xrVisit=[01]$/);
      expect(xrVisit([duplicate, last], 3000, params.get('xrVisit'))).toBe(shot);
    }
    setXRVisit(params, [last, first], first.id);
    expect(params.has('xrVisit')).toBe(false);
  });

  it('ignores stale or malformed XR selections', () => {
    for (const raw of ['-1', '0.1', '01', '2', '', null, 'last']) {
      expect(xrVisit([last, duplicate], 3000, raw)).toBeUndefined();
    }
    expect(xrVisit([last], 3000, '0')).toBeUndefined();
    expect(xrVisit([last, duplicate], 3001, '0')).toBeUndefined();
  });

  it('opens at the most recent valid location regardless of server order, taking the last tie', () => {
    const unlocated = { ...memory('unknown', 5000), lon: undefined };
    const broken = [outside, unlocated, memory('no time', NaN)];
    expect(latestLocated([last, first, ...broken])).toBe(last);
    expect(latestLocated([last, duplicate, first])).toBe(duplicate);
    expect(latestLocated(broken)).toBeNull();
  });

  it('finds the stop of a link from before 1.0, where a day without an hour began at midnight in UTC', () => {
    const midnight = Date.UTC(2026, 2, 14);
    const dated: AtlasMemory = { ...memory('dated', midnight + 4 * 3_600_000), day: '2026-03-14', timeEstimated: true };
    const timed: AtlasMemory = { ...memory('timed', midnight + 9 * 3_600_000), day: '2026-03-14' };
    expect(linkedMoment([timed, dated], midnight)).toBe(dated.timeMs);
    expect([linkedMoment([timed], midnight), linkedMoment([dated], midnight + 1), linkedMoment([dated], midnight - 86_400_000)])
      .toEqual([midnight, midnight + 1, midnight - 86_400_000]);
    // Five in the afternoon in Los Angeles is midnight in UTC. A link to that stop is not one to the day.
    const five = memory('five', midnight);
    expect(linkedMoment([dated, five], midnight)).toBe(midnight);
  });

  it('steps through simultaneous memories by selection and stops at both ends', () => {
    const visits = [last, outside, duplicate, first];
    expect(adjacentMemory(visits, 3000, last.id, 1)).toBe(duplicate);
    expect(adjacentMemory(visits, 3000, duplicate.id, -1)).toBe(last);
    expect(adjacentMemory(visits, 3000, duplicate.id, 1)).toBe(duplicate);
    expect(adjacentMemory(visits, 1000, first.id, -1)).toBe(first);
  });

  it('uses the playhead between visits, even with an older memory selected', () => {
    const visits = [last, outside, first];
    expect(adjacentMemory(visits, 2000, first.id, -1)).toBe(first);
    expect(adjacentMemory(visits, 2000, first.id, 1)).toBe(last);
    expect(adjacentMemory([outside], 2000, null, 1)).toBeUndefined();
  });
});

describe('a view that says where this device is', () => {
  const device = { lat: 48.85837, lon: 2.294481 };

  it('is any view near a place where the map has shown it, from whatever height', () => {
    expect(awayFrom({ ...device, height: 5_000 }, [device])).toBe(false);
    expect(awayFrom({ ...device, height: 20_000_000 }, [device])).toBe(false);
    expect(awayFrom({ lat: 48.9, lon: 2.35, height: 5_000 }, [{ lat: 38.7, lon: -9.1 }, device])).toBe(false);
  });

  it('is no view elsewhere, and none at all before the map has shown it', () => {
    expect(awayFrom({ lat: 38.7, lon: -9.1, height: 5_000 }, [device])).toBe(true);
    expect(awayFrom({ ...device, height: 5_000 }, [])).toBe(true);
  });
});

describe('returning to a saved view', () => {
  const source = 'https://mock.example.test/story?token=fixture-token';
  const key = resumeKey(source, 'fixture-story');
  const point: ResumePoint = {
    camera: { lat: 35.6895, lon: 139.6917, height: 12400, heading: 75, pitch: -45 },
    timeMs: 1750, mode: 'columbus', context: 'memory', focus: first.id, rate: -2,
  };
  const saved = new Map<string, string>();
  beforeEach(() => {
    saved.clear();
    vi.stubGlobal('localStorage', {
      setItem: (k: string, v: string) => saved.set(k, v),
      getItem: (k: string) => saved.get(k) ?? null,
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('restores pose, projection, time, focus and reverse speed after the anchor is loaded again', () => {
    rememberView(key, point, first);
    expect(readView(key, [last, { ...first, title: 'renamed' }], 1000, 3000)).toEqual(point);
  });

  it('preserves an overview without reopening memory details', () => {
    const overview: ResumePoint = { ...point, mode: '2d', context: 'overview', focus: null, timeMs: 1000 };
    rememberView(key, overview, first);
    expect(readView(key, [first, last], 1000, 3000)).toEqual(overview);
  });

  it('separates stories and servers without persisting a URL, token or title', () => {
    rememberView(key, point, first);
    expect(readView(resumeKey('demo', 'fixture-story'), [first], 1000, 3000)).toBeNull();
    expect(readView(resumeKey(source, 'other-story'), [first], 1000, 3000)).toBeNull();
    expect(JSON.stringify([...saved])).not.toMatch(/mock\.example|fixture-token|fixture-story|first/);
  });

  it('ignores stale bookmarks after an account or history scope change', () => {
    rememberView(key, point, first);
    for (const changed of [last, { ...first, timeMs: 1250 }, { ...first, lat: 35.65 }, { ...first, lon: 128 }]) {
      expect(readView(key, [changed], 1000, 3000)).toBeNull();
    }
    expect(readView(key, [first], 1800, 3000)).toBeNull();
    expect(readView(key, [first], 1000, 1600)).toBeNull();
  });

  it('comes back to a place with a date after the end of its story\'s own clock', () => {
    rememberView(key, { ...point, timeMs: last.timeMs, focus: last.id }, last);
    expect(readView(key, [first, last], 1000, 2000)).toMatchObject({ timeMs: 3000, focus: last.id });
    // At no other moment out there.
    rememberView(key, { ...point, timeMs: 2500, focus: last.id }, last);
    expect(readView(key, [first, last], 1000, 2000)).toBeNull();
  });

  it('rejects invalid poses and falls back to safe playback settings for unknown values', () => {
    rememberView(key, point, first);
    const data = JSON.parse(saved.get(key)!);
    for (const pose of ['190,0,12345', '0,0,0', '0,0,200000001', 'not a camera']) {
      saved.set(key, JSON.stringify({ ...data, pose }));
      expect(readView(key, [first], 1000, 3000)).toBeNull();
    }
    saved.set(key, JSON.stringify({ ...data, rate: 100, mode: 'unknown', context: 'unknown' }));
    expect(readView(key, [first], 1000, 3000)).toEqual({ ...point, rate: 1, mode: '3d', context: 'free' });
  });

  it('keeps the story usable if browser storage is corrupt or inaccessible', () => {
    saved.set(key, '{');
    expect(readView(key, [first], 1000, 3000)).toBeNull();
    const denied = () => { throw new Error('Access denied'); };
    vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
    expect(() => rememberView(key, point, first)).not.toThrow();
    expect(readView(key, [first], 1000, 3000)).toBeNull();
  });
});
