import * as Cesium from 'cesium';
import { describe, expect, it } from 'vitest';
import { buildScrapbookStory, curateJourney } from '@companion-atlas/story';
import { deriveModel, type AtlasMemory } from '../src/model/atlasModel.js';
import { addTravelLayer, scrapbookPlan, travelPose } from '../src/renderers/journeyTravel.js';
import { travelLegs } from '../src/story/travel.js';
import {
  applyTravelEdits, chosenMode, isTravelEdit, legMetrics, travelLabel, type TravelEdit,
} from '../src/story/travelDisplay.js';

const HOUR = 3_600_000;
const stop = (id: string, lon: number, hours: number): AtlasMemory => ({
  id, title: id, timeMs: hours * HOUR,
  lat: 0, lon, whenDate: '', whenTime: '', tod: 'day', gradient: '',
});
const stops = [stop('a', 0, 0), stop('b', 0.007, 0.2), stop('c', 0.67, 1.2), stop('d', 0.68, 1.45)];
const edit: TravelEdit = { fromId: 'b', toId: 'c', mode: 'train' };
const date = (ms: number) => Cesium.JulianDate.fromDate(new Date(ms));

describe('scrapbook travel choices', () => {
  it('accepts known options and rejects malformed saved edits', () => {
    expect([edit, { ...edit, mode: 'auto' }, { ...edit, mode: 'skip' }].every(isTravelEdit)).toBe(true);
    expect([null, {}, { ...edit, fromId: 1 }, { ...edit, mode: 'constructor' }, { ...edit, mode: 'teleport' }]
      .some(isTravelEdit)).toBe(false);
  });
  it('edits just the chosen connection and can return to automatic', () => {
    const edited = applyTravelEdits(stops, [edit]);
    const leg = travelLegs(edited)[1]!;
    expect(travelLabel(leg)).toBe('Train · Selected');
    expect(legMetrics(leg)).toContain('≥73 km/h');
    expect(stops[2]!.travelFromPrevious).toBeUndefined();
    const reset = applyTravelEdits(edited, [{ ...edit, mode: 'auto' }]);
    expect(reset[2]!.travelFromPrevious).toBeUndefined();
    expect(travelLabel(travelLegs(reset)[1]!)).toBe('Possibly road or rail');
    const inserted = [...stops.slice(0, 2), stop('extra', 0.35, 0.7), ...stops.slice(2)];
    expect(travelLegs(applyTravelEdits(inserted, [edit])).every(l => chosenMode(l) === 'auto')).toBe(true);
  });
  it('replays the corrected pair from both manual and curated stories', () => {
    for (const build of [buildScrapbookStory, curateJourney]) {
      const story = build(applyTravelEdits(stops, [edit]));
      const memories = deriveModel(story).memories;
      expect(scrapbookPlan(story, memories, false)?.map(chosenMode)).toEqual(['auto', 'train', 'auto']);
      const plain = { ...story, provenance: undefined };
      expect(scrapbookPlan(plain, memories, false)).toBeUndefined();
      expect(scrapbookPlan(plain, memories, true)).toHaveLength(3);
      const path = stops.map(s => ({ lat: s.lat!, lon: s.lon!, time: new Date(s.timeMs).toISOString() }));
      expect(scrapbookPlan({ ...story, items: [{ type: 'track', id: 'real', path }] }, memories, false)).toEqual([]);
    }
  });
});

describe('scrapbook globe', () => {
  it('keeps the camera and point together on forward and reverse seeks and eases through a stop', () => {
    const legs = travelLegs(stops);
    const ds = new Cesium.CustomDataSource('journey');
    addTravelLayer(ds, legs);
    expect(ds.entities.values.filter(e => e.polyline)).toHaveLength(1);
    const marker = ds.entities.getById('atlas-traveler')!.position!;
    for (const hour of [0, 0.2, 0.7, 1.3, 1.2, 0.7, 0.05]) {
      const ms = hour * HOUR;
      const camera = travelPose(legs, ms)!;
      const p = Cesium.Cartographic.fromCartesian(marker.getValue(date(ms))!);
      expect(camera.lon).toBeCloseTo(Cesium.Math.toDegrees(p.longitude), 6);
      expect(camera.lat).toBeCloseTo(Cesium.Math.toDegrees(p.latitude), 6);
      expect(camera.height).toBeGreaterThan(p.height);
    }
    for (const ms of [stops[1]!.timeMs, stops[2]!.timeMs]) {
      expect(travelPose(legs, ms - 1)!.height).toBeCloseTo(travelPose(legs, ms)!.height, 3);
    }
    expect(marker.getValue(date(stops[3]!.timeMs))).toBeUndefined();
  });
  it('splits the line and hides both point and camera for a skipped connection', () => {
    const legs = travelLegs(applyTravelEdits(stops, [{ ...edit, mode: 'skip' }]));
    const ds = new Cesium.CustomDataSource('journey');
    addTravelLayer(ds, legs);
    expect(ds.entities.values.filter(e => e.polyline)).toHaveLength(2);
    expect(ds.entities.getById('atlas-traveler')!.position!.getValue(date(HOUR))).toBeUndefined();
    expect(travelPose(legs, HOUR)).toBeUndefined();
  });
  it('draws every way of a scrapbook, and leaves out the ways within the home town of a connected Memory', () => {
    // Twenty minutes between stops about a kilometer apart, up and down one road.
    const day = Array.from({ length: 80 }, (_, i) => stop('s' + i, 0.01 * (i % 20) + 0.0001 * i, i / 3));
    const points = (scrapbook: boolean) => {
      const ds = new Cesium.CustomDataSource('journey');
      addTravelLayer(ds, travelLegs(day), scrapbook);
      return ds.entities.values.flatMap(e => e.polyline?.positions?.getValue(date(0)) as Cesium.Cartesian3[] ?? []).length;
    };
    expect(points(true)).toBe(80);
    expect(points(false)).toBe(0);
  });
  it('does not emit a path or cursor for a long gap even with a selected mode', () => {
    const legs = travelLegs(applyTravelEdits([stops[1]!, stop('c', 0.67, 30)], [edit]));
    const ds = new Cesium.CustomDataSource('journey');
    addTravelLayer(ds, legs);
    expect(ds.entities.values).toHaveLength(0);
    expect(travelPose(legs, HOUR)).toBeUndefined();
  });
});
