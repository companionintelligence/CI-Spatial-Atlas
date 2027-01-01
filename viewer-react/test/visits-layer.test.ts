import * as Cesium from 'cesium';
import { describe, expect, it } from 'vitest';
import { buildVisitsLayer, VISIT_COLOR, VISIT_LABEL_DISTANCE } from '../src/renderers/visitsLayer.js';
import type { TimelineVisit } from '../src/memory/timelineVisits.js';

const now = Cesium.JulianDate.fromDate(new Date(0));
const value = (property: Cesium.Property | undefined) => property?.getValue(now);
/** Made-up visits in Lisbon. */
const visit = (id: string, title?: string): TimelineVisit => ({
  id, position: { lat: 38.71, lon: -9.14 }, ...(title ? { title } : {}), start: '2026-05-09T09:00:00Z',
});

describe('the Timeline visits layer', () => {
  it('has a ring for each visit, once, in a data source of its own', () => {
    const ds = buildVisitsLayer([visit('a', 'Home'), visit('a'), visit('b')]);
    expect(ds.name).toBe('atlas-timeline-visits');
    expect(ds.entities.values.map((e) => e.id)).toEqual(['visit:a', 'visit:b']);
    expect(buildVisitsLayer([]).entities.values).toEqual([]);
  });

  it('looks unlike a photo: smaller, open and blue where a photo\'s pin is solid and ivory', () => {
    const point = buildVisitsLayer([visit('a')]).entities.getById('visit:a')!.point!;
    const ring = Cesium.Color.fromCssColorString(VISIT_COLOR);
    expect(value(point.pixelSize)).toBeLessThan(10);
    expect(Cesium.Color.equals(value(point.outlineColor), ring)).toBe(true);
    expect(value(point.color).alpha).toBeLessThan(0.5);
    expect(Cesium.Color.equals(ring, Cesium.Color.fromCssColorString('#fff8e9'))).toBe(false);
    expect(Cesium.Color.equals(ring, Cesium.Color.fromCssColorString('#b79cff'))).toBe(false);
  });

  it('names a visit that has a name, only close up', () => {
    const ds = buildVisitsLayer([visit('a', 'Home'), visit('b')]);
    const label = ds.entities.getById('visit:a')!.label!;
    expect(value(label.text)).toBe('Home');
    expect(value(label.distanceDisplayCondition)).toMatchObject({ near: 0, far: VISIT_LABEL_DISTANCE });
    expect(ds.entities.getById('visit:b')!.label).toBeUndefined();
  });
});
