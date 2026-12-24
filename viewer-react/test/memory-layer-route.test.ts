/**
 * The "journey (time-ordered)" route line `buildMemoryLayer` always drew.
 *
 * Nothing renders here — same bargain as `authoring-entities.test.ts`: the
 * function builds a `Cesium.CustomDataSource` and this inspects the entities
 * in it, in Node, with no DOM or WebGL context.
 *
 * The defect this exists for: the route line (and its moving "traveler" dot)
 * ran straight through wherever a note was about to land, unconditionally,
 * because nothing about placing a note ever asked whether the line should be
 * there. It read as something the note tool had just drawn. `showRoute`
 * (threaded from `CesiumStoryViewer`'s `hideJourneyRoute` prop, true while
 * the Note tool is armed) is the fix — this file is the property that must
 * hold for it to actually be one: the pins and their labels are unaffected,
 * only the route arc and the traveler disappear.
 */
import { describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import { buildMemoryLayer } from '../src/renderers/CesiumStoryViewer.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';

const mem = (over: Partial<AtlasMemory> & { id: string }): AtlasMemory => ({
  title: over.id,
  timeMs: 0,
  whenDate: '', whenTime: '', tod: 'day',
  gradient: '',
  ...over,
});

const TWO_LOCATED: AtlasMemory[] = [
  mem({ id: 'a', lat: 0, lon: 0, timeMs: 1000 }),
  mem({ id: 'b', lat: 1, lon: 1, timeMs: 2000 }),
];

describe('buildMemoryLayer: the journey route', () => {
  it('follows the short path over the date line during playback', () => {
    const layer = buildMemoryLayer([
      mem({ id: 'west', lat: 45, lon: 170, timeMs: 1000 }),
      mem({ id: 'east', lat: 45, lon: -170, timeMs: 3000 }),
    ], null, true);
    const midpoint = layer.entities.getById('atlas-traveler')!.position!.getValue(
      Cesium.JulianDate.fromDate(new Date(2000)),
    )!;
    const point = Cesium.Cartographic.fromCartesian(midpoint);
    expect(Math.abs(Cesium.Math.toDegrees(point.longitude))).toBeCloseTo(180);
    expect(Cesium.Math.toDegrees(point.latitude)).toBeGreaterThan(45);
  });

  it('leaves out a photo without a date, and still joins the stops of a story without times', () => {
    const points = (memories: AtlasMemory[]) => buildMemoryLayer(memories, null, true).entities.values
      .flatMap((e) => (e.polyline?.positions?.getValue(Cesium.JulianDate.now()) as Cesium.Cartesian3[] | undefined)?.length ?? []);
    expect(points([mem({ id: 'slide', lat: 5, lon: 5, timeMs: 1000, timeEstimated: true, itemType: 'photo' }), ...TWO_LOCATED])).toEqual([2]);
    expect(points(TWO_LOCATED.map((m) => ({ ...m, timeMs: 0, timeEstimated: true })))).toEqual([2]);
  });

  it('goes to the other side of the Earth in a way that Cesium can draw, and the traveler keeps to it', () => {
    const layer = buildMemoryLayer([
      mem({ id: 'ronda', lat: 36.7423, lon: -5.1671, timeMs: 0 }),
      mem({ id: 'auckland', lat: -36.8485, lon: 174.7633, timeMs: 100_000 }),
    ], null, true);
    const line = layer.entities.values.find((e) => e.polyline)!.polyline!.positions!;
    const way = (line.getValue(Cesium.JulianDate.now()) as Cesium.Cartesian3[]).map((p) => Cesium.Cartographic.fromCartesian(p));
    // The development build of Cesium refuses a leg for which the one in the app would look forever.
    const legs = way.slice(1).map((end, i) => new Cesium.EllipsoidGeodesic(way[i]!, end));
    expect(legs).toHaveLength(2);
    const traveler = layer.entities.getById('atlas-traveler')!.position!;
    const steps = Array.from({ length: 101 }, (_, s) => traveler.getValue(Cesium.JulianDate.fromDate(new Date(s * 1000)))!);
    for (const [s, place] of steps.entries()) {
      const leg = legs[s <= 50 ? 0 : 1]!;
      const beside = leg.interpolateUsingFraction(s <= 50 ? s / 50 : (s - 50) / 50);
      expect(Cesium.Cartesian3.distance(place, Cesium.Cartographic.toCartesian(beside))).toBeLessThan(20_000);
      if (s) expect(Cesium.Cartesian3.distance(place, steps[s - 1]!)).toBeLessThan(210_000);
    }
  });

  it('does not stop the page when a story has its places in metres instead of degrees', () => {
    const traveler = buildMemoryLayer([
      mem({ id: 'a', lat: 8174883.829608468, lon: 3255351.734414387, timeMs: 0 }),
      mem({ id: 'b', lat: 7659239.136278973, lon: -416429.1080930736, timeMs: 2000 }),
    ], null, true).entities.getById('atlas-traveler')!.position!;
    const { atan2 } = Math;
    let turns = 0;
    // Cesium calls it in every turn of its search for the shortest way.
    const search = vi.spyOn(Math, 'atan2').mockImplementation((y, x) => {
      if ((turns += 1) > 10_000) throw new Error('This never ends');
      return atan2(y, x);
    });
    try {
      const place = traveler.getValue(Cesium.JulianDate.fromDate(new Date(1000)))!;
      expect(Cesium.Cartesian3.magnitude(place)).toBeGreaterThan(6_300_000);
    } finally {
      search.mockRestore();
    }
  });

  it('is drawn, with its traveler, when showRoute is true and 2+ memories are located', () => {
    const ds = buildMemoryLayer(TWO_LOCATED, null, true);
    const withPolyline = ds.entities.values.filter((e) => e.polyline);
    expect(withPolyline).toHaveLength(1);
    expect(ds.entities.getById('atlas-traveler')).toBeTruthy();
  });

  it('is omitted entirely when showRoute is false — the note-mode case', () => {
    const ds = buildMemoryLayer(TWO_LOCATED, null, false);
    expect(ds.entities.values.filter((e) => e.polyline)).toHaveLength(0);
    expect(ds.entities.getById('atlas-traveler')).toBeFalsy();
  });

  it('still draws every pin and its label when the route is suppressed', () => {
    // Hiding the route must not read as hiding memories — only the line.
    const shown = buildMemoryLayer(TWO_LOCATED, null, false);
    expect(shown.entities.getById('mem:a')).toBeTruthy();
    expect(shown.entities.getById('mem:b')).toBeTruthy();
    expect(shown.entities.getById('mem:a')?.label).toBeTruthy();
  });

  it('is one line for a trip somebody makes again and again, and no web of lines over their home town', () => {
    const memories = Array.from({ length: 300 }, (_, i) => mem(i % 30
      ? { id: `m${i}`, lat: 37.77 + 0.03 * Math.sin(i), lon: -122.43 + 0.03 * Math.cos(i * 1.3), timeMs: i }
      : { id: `m${i}`, lat: 48.85, lon: 2.35, timeMs: i }));
    const ds = buildMemoryLayer(memories, null, true);
    const lines = ds.entities.values.filter((e) => e.polyline);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.polyline!.positions!.getValue(Cesium.JulianDate.now())).toHaveLength(2);
    expect(ds.entities.values.filter((e) => e.point && e.id.startsWith('mem:'))).toHaveLength(300);
    // One switch for all lines: see `bindPinVisibility`.
    ds.entities.getById('atlas-route')!.show = false;
    expect(lines[0]!.isShowing).toBe(false);
  });

  it('never draws a route for fewer than two located memories, regardless of showRoute', () => {
    const one = buildMemoryLayer([mem({ id: 'a', lat: 0, lon: 0, timeMs: 1000 })], null, true);
    expect(one.entities.values.filter((e) => e.polyline)).toHaveLength(0);
    expect(one.entities.getById('atlas-traveler')).toBeFalsy();
  });
});
