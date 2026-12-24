import * as Cesium from 'cesium';
import { describe, expect, it } from 'vitest';
import type { Story } from '@companion-atlas/story';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { buildMemoryLayer } from '../src/renderers/CesiumStoryViewer.js';
import { recordedWays } from '../src/story/recordedWays.js';

const START = Date.UTC(2026, 4, 16, 16);
const minute = (n: number) => START + n * 60_000;
const track = (id: string, points: [minutes: number, lon: number, lat: number][]) => ({
  type: 'track' as const, id, path: points.map(([m, lon, lat]) => ({ lon, lat, time: new Date(minute(m)).toISOString() })),
});
const story = (...items: Story['items'] & object) => ({ items });
const stop = (id: string, m: number, lon: number, lat: number): AtlasMemory & { lat: number; lon: number } =>
  ({ id, title: id, timeMs: minute(m), whenDate: '', whenTime: '', tod: 'day', gradient: '', lat, lon });

// North along the coast, then east.
const walk = track('walk', [[0, -122.5, 37.7], [30, -122.5, 37.75], [60, -122.45, 37.75]]);
const start = stop('start', 0, -122.5, 37.7);
const corner = stop('corner', 30, -122.503, 37.75);
const end = stop('end', 60, -122.45, 37.75);
const dinner = stop('dinner', 180, -122.41, 37.79);

describe('the way that a recording shows', () => {
  it('is known between stops that it passed at their times', () => {
    const recorded = recordedWays(story(walk));
    expect(recorded(start, corner)).toBe(true);
    // Halfway along a leg, between two samples.
    expect(recorded(stop('beach', 15, -122.5, 37.725), end)).toBe(true);
    // After its end, and at the right time but in another town.
    expect(recorded(end, dinner)).toBe(false);
    expect(recorded(start, stop('friend', 30, -73.9, 40.7))).toBe(false);
    expect(recordedWays(story())(start, end)).toBe(false);
    expect(recordedWays(null)(start, end)).toBe(false);
  });

  it('needs one recording for both stops, and holds over the date line', () => {
    const morning = track('morning', [[0, 179.9, -17], [10, -179.9, -17]]);
    const evening = track('evening', [[60, -179.7, -17], [70, 179.9, -17]]);
    const recorded = recordedWays(story(morning, evening));
    expect(recorded(stop('a', 0, 179.9, -17), stop('b', 5, 180, -17))).toBe(true);
    expect(recorded(stop('b', 5, 180, -17), stop('c', 65, -179.9, -17))).toBe(false);
  });

  it('goes on after a pause, in whatever order the parts are listed', () => {
    const before = track('before', [[0, -122.5, 37.7], [30, -122.5, 37.75]]);
    const after = track('after', [[90, -122.501, 37.75], [120, -122.45, 37.75]]);
    const recorded = recordedWays(story(after, before));
    const lunch = stop('lunch', 60, -122.502, 37.75);
    const home = stop('home', 120, -122.45, 37.75);
    expect(recorded(start, home)).toBe(true);
    expect(recorded(start, lunch)).toBe(true);
    expect(recorded(lunch, home)).toBe(true);
    // Something else that was recorded at the same time does not go on with it.
    const dog = track('dog', [[10, -122.5, 37.75], [40, -122.52, 37.75]]);
    expect(recordedWays(story(before, dog))(start, stop('pond', 40, -122.52, 37.75))).toBe(false);
    // Nor does a friend's walk between the two parts end this one.
    const friend = track('friend', [[40, -122.4, 37.8], [60, -122.41, 37.8]]);
    const both = recordedWays(story(before, friend, after));
    expect([both(start, home), both(start, lunch), both(lunch, home)]).toEqual([true, true, true]);
    expect(both(start, stop('friend', 60, -122.41, 37.8))).toBe(false);
  });

  it('is known between stops without a date that it came by', () => {
    const someday = (id: string, lon: number, lat: number) => ({ ...stop(id, 600, lon, lat), undated: true });
    const recorded = recordedWays(story(walk));
    const bench = someday('bench', -122.501, 37.75);
    expect(recorded(someday('gate', -122.5, 37.701), bench)).toBe(true);
    expect(recorded(start, bench)).toBe(true);
    expect(recorded(bench, someday('hotel', -122.41, 37.79))).toBe(false);
  });

  it('gets no straight line and no second dot beside it on the map', () => {
    const ds = buildMemoryLayer([start, corner, end, dinner], null, true, undefined, false, recordedWays(story(walk)));
    const lines = ds.entities.values.filter((entity) => entity.polyline);
    expect(lines).toHaveLength(1);
    const ends = (lines[0]!.polyline!.positions!.getValue(Cesium.JulianDate.now()) as Cesium.Cartesian3[])
      .map((point) => +Cesium.Math.toDegrees(Cesium.Cartographic.fromCartesian(point).longitude).toFixed(3));
    expect(ends).toEqual([-122.45, -122.41]);
    const dotAt = (m: number) => ds.entities.getById('atlas-traveler')!.position!.getValue(Cesium.JulianDate.fromDate(new Date(minute(m))));
    expect(dotAt(20)).toBeUndefined();
    expect(dotAt(120)).toBeDefined();
  });
});
