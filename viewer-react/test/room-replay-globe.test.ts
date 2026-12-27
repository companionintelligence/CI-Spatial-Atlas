import { describe, expect, it } from 'vitest';
import { Cartesian3, Cartographic, Math as Angle } from 'cesium';
import { globeGeometry } from '../src/room-replay/globe.js';
import { geoPosition, sampleReplay } from '../src/room-replay/shared.js';

describe('Atlas room replay globe', () => {
  it('projects each actual observation once and connects only the registered movement', () => {
    const pair = sampleReplay();
    const data = globeGeometry(pair)!;
    expect(data.marks).toHaveLength(pair.earlier.objects.length + pair.later.objects.length);
    expect(data.moves.map(move => move.thingId)).toEqual(['seat-a']);
    const [start, end] = data.moves[0].positions;
    expect(Cartesian3.distance(start, end)).toBeCloseTo(Math.sqrt(13), 4);
    for (const mark of data.marks) {
      const visit = pair[mark.side];
      const seen = visit.objects.find(o => o.thingId === mark.thingId)!;
      const geo = geoPosition(visit, seen.position)!;
      const location = Cartographic.fromCartesian(mark.position);
      expect(Angle.toDegrees(location.latitude)).toBeCloseTo(geo.lat, 8);
      expect(Angle.toDegrees(location.longitude)).toBeCloseTo(geo.lon, 8);
      expect(Cartesian3.distance(data.bounds.center, mark.position)).toBeLessThanOrEqual(data.bounds.radius + .001);
    }
  });

  it('does not invent coordinates or connect unanchored observations', () => {
    const pair = sampleReplay();
    delete pair.later.origin;
    expect(() => globeGeometry(pair)).toThrow(/origin/);
    delete pair.earlier.origin;
    expect(globeGeometry(pair)).toBeNull();
  });

  it('does not turn a changed origin into an apparent movement', () => {
    const pair = sampleReplay();
    pair.later.origin!.lon += .001;
    expect(() => globeGeometry(pair)).toThrow(/origin/);
  });

  it('keeps a room at the date line in one local view, preserving relative height', () => {
    const pair = sampleReplay();
    for (const visit of [pair.earlier, pair.later]) visit.origin = {lat: 0, lon: 180, heightM: -20};
    const data = globeGeometry(pair)!;
    expect(data.bounds.radius).toBeLessThan(5);
    expect(data.bounds.center.x).toBeLessThan(-6_300_000);
    const z = data.marks.map(mark => Cartographic.fromCartesian(mark.position).height);
    expect(Math.min(...z)).toBeGreaterThanOrEqual(-.00001);
    expect(Math.max(...z) - Math.min(...z)).toBeCloseTo(1.05 - .33, 5);
  });

  it('rejects a misregistered visit before plotting', () => {
    const pair = sampleReplay();
    pair.later.frame = 'unregistered';
    expect(() => globeGeometry(pair)).toThrow(/aligned|frame/);
  });
});
