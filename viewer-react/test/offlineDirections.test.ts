import { describe, expect, it } from 'vitest';
import { coordinates, itinerary, instruction, type Route } from '../src/offline/itinerary';

import { announcement, narration } from '../src/offline/voice';

const path: Route = {
  engine: 'OsmAnd',
  profile: 'pedestrian',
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
    expect(first.state === 'guiding' && first.index).toBe(1);
    expect(first.state === 'guiding' && Math.round(first.next)).toBe(56);
    for (const lat of [0.00099, 0.001]) {
      const bend = guide.locate({ lat, lon: 0 });
      expect(bend.state === 'guiding' && bend.index).toBe(1);
      expect(bend.state === 'guiding' && bend.next < 2).toBe(true);
    }
    for (const fix of [
      { lat: 0.001, lon: 0.0001 },
      { lat: 0.0009, lon: 0 },
    ]) {
      const next = guide.locate(fix);
      expect(next.state === 'guiding' && next.index).toBe(2);
    }
    expect(guide.locate({ lat: 0.001, lon: 0.001 }).state).toBe('arrived');
  });
  it('detects a detour and avoids declaring arrival across a gap', () => {
    expect(itinerary(path).locate({ lat: 0.0005, lon: 0.001 }).state).toBe('off-route');
    expect(itinerary(path).locate({ lat: 0.0008, lon: 0.001 }).state).toBe('guiding');
  });
  it('retains street and roundabout exit decisions', () => {
    expect(instruction(path.steps[1]).label).toBe('Turn right onto Cross Street');
    expect(instruction({ at: 1, action: 'roundabout', road: '', exit: 3 }).label).toContain('exit 3');
  });
});

describe('Offline driving guidance', () => {
  const car: Route = { ...path, profile: 'car' };
  const right = car.steps[1];

  it('does not jump to the destination on a parallel return lane', () => {
    const guide = itinerary({
      ...car,
      points: [
        [0, 0],
        [0, 0.005],
        [0.00009, 0.005],
        [0.00009, 0],
      ],
      steps: [car.steps[0], right, { ...car.steps[2], at: 3 }],
    });
    for (const lon of [0, 0.00009, 0.00005]) {
      const result = guide.locate({ lat: 0, lon });
      expect(result.state === 'guiding' && result.index).toBe(1);
    }
    guide.locate({ lat: 0.005, lon: 0 });
    guide.locate({ lat: 0.005, lon: 0.00009 });
    expect(guide.locate({ lat: 0, lon: 0.00009 }).state).toBe('arrived');
  });
  it('allows road offsets but detects leaving the road or reversing course', () => {
    const guide = itinerary(car);
    expect(guide.locate({ lat: 0.0005, lon: -0.00045 }).state).toBe('guiding');
    expect(guide.locate({ lat: 0.0005, lon: -0.0006 }).state).toBe('off-route');
    expect(guide.locate({ lat: 0, lon: 0 }).state).toBe('off-route');
  });
  it('uses car labels, metric distances and earlier notices at road speeds', () => {
    expect(instruction(path.steps[0], 'car').label).toBe('Start driving');
    expect(announcement(right, 74, 'car', 8).clips).toEqual(['in-75', 'right']);
    expect(announcement(right, 15, 'car', 8).clips).toEqual(['right']);
    expect(announcement(right, 74, 'pedestrian', 1).phase).toBe('cruise');
    expect(announcement(right, 300, 'car', 24).clips).toEqual(['in-300', 'right']);
    expect(announcement(right, 300, 'car', NaN).phase).toBe('cruise');
    expect(announcement(right, 40, 'car', 24).phase).toBe('turn');
  });
  it('only speaks bundled cues and keeps arrival separate from approaching', () => {
    const circle = { ...right, action: 'roundabout', exit: 3, road: 'secret text' };
    expect(announcement(circle, 0, 'car', 0).clips).toEqual(['exit-3']);
    expect(announcement({ ...circle, exit: 11 }, 0, 'car', 0).clips).toEqual(['roundabout']);
    expect(announcement(path.steps[2], 27, 'car', 0).clips).toEqual(['in-30', 'ahead']);
  });
  it('does not chatter when GPS speed oscillates around a threshold', () => {
    const speak = narration();
    expect([
      speak(1, 'advance'),
      speak(1, 'cruise'),
      speak(1, 'advance'),
      speak(1, 'turn'),
      speak(1, 'turn'),
      speak(2, 'advance'),
    ]).toEqual([true, false, false, true, false, true]);
  });
});
