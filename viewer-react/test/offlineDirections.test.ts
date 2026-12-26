import { describe, expect, it } from 'vitest';
import { coordinates, itinerary, instruction, type Walk } from '../src/offline/itinerary';

const path: Walk = {
  engine: 'OsmAnd',
  meters: 222,
  seconds: 135,
  points: [
    [0, 0],
    [0, 0.001],
    [0.001, 0.001],
  ],
  steps: [
    { at: 0, action: 'depart', road: '', exit: 0 },
    { at: 1, action: 'right', road: 'Cross Street', exit: 0 },
    { at: 2, action: 'arrive', road: '', exit: 0 },
  ],
};

describe('Downloaded walking directions', () => {
  it('keeps GeoJSON order separate from typed latitude, longitude', () => {
    expect(coordinates('42.1, -1.2')).toEqual({ lat: 42.1, lon: -1.2 });
    expect(coordinates('91, 1')).toBeUndefined();
    expect(coordinates('1, https://invalid')).toBeUndefined();
  });
  it('advances a turn without reversing for a small GPS wobble', () => {
    const guide = itinerary(path);
    const first = guide.locate({ lat: 0.0005, lon: 0 });
    expect(first.state === 'walking' && first.index).toBe(1);
    expect(first.state === 'walking' && Math.round(first.next)).toBe(56);
    for (const lat of [0.00099, 0.001]) {
      const bend = guide.locate({ lat, lon: 0 });
      expect(bend.state === 'walking' && bend.index).toBe(1);
      expect(bend.state === 'walking' && bend.next < 2).toBe(true);
    }
    for (const fix of [
      { lat: 0.001, lon: 0.0001 },
      { lat: 0.0009, lon: 0 },
    ]) {
      const next = guide.locate(fix);
      expect(next.state === 'walking' && next.index).toBe(2);
    }
    expect(guide.locate({ lat: 0.001, lon: 0.001 }).state).toBe('arrived');
  });
  it('detects a detour and avoids declaring arrival across a gap', () => {
    expect(itinerary(path).locate({ lat: 0.0005, lon: 0.001 }).state).toBe('off-route');
    expect(itinerary(path).locate({ lat: 0.0008, lon: 0.001 }).state).toBe('walking');
  });
  it('retains street and roundabout exit decisions', () => {
    expect(instruction(path.steps[1]).label).toBe('Turn right onto Cross Street');
    expect(instruction({ at: 1, action: 'roundabout', road: '', exit: 3 }).label).toContain('exit 3');
  });
});
