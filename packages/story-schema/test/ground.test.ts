/** A walk at 2,500 m belongs on the map, not 2,500 m above it. Only what flies keeps its height. */
import { describe, expect, it } from 'vitest';
import { geoJsonToItems, gpxToItems, kmlToItems, liesOnGround, storyToCzml, storyToKml } from '../src/index.js';
import type { Item, Story } from '../src/index.js';

type LineItem = Extract<Item, { type: 'line' }>;
const line = (items: Item[]) => items.find((item) => item.type === 'line') as LineItem;
const storyOf = (items: Item[]) => ({ schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [], items }) as Story;

const gpxRoute = (ele: number) => `<?xml version="1.0"?><gpx version="1.1" creator="t" xmlns="http://www.topografix.com/GPX/1/1">
  <rte><name>Way</name><rtept lat="46.0" lon="7.7"><ele>${ele}</ele></rtept><rtept lat="46.1" lon="7.8"><ele>${ele}</ele></rtept></rte></gpx>`;
const geoRoute = (ele: number) => ({ type: 'LineString', coordinates: [[7.7, 46, ele], [7.8, 46.1, ele]] });
const kmlShape = (mode: string, shape = 'LineString') => {
  const coordinates = '<coordinates>7.7,46,2500 7.8,46.1,2600 7.9,46,2550 7.7,46,2500</coordinates>';
  const inside = shape === 'Polygon' ? `<outerBoundaryIs><LinearRing>${coordinates}</LinearRing></outerBoundaryIs>` : coordinates;
  return `<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2"><Placemark><${shape}>${mode}${inside}</${shape}></Placemark></kml>`;
};

describe('lines from files', () => {
  it.each([['GPX', (ele: number) => gpxToItems(gpxRoute(ele))], ['GeoJSON', (ele: number) => geoJsonToItems(geoRoute(ele))]])(
    '%s: a route lies on the ground, an air route does not', (_, read) => {
      expect(liesOnGround(line(read(2500)))).toBe(true);
      expect(liesOnGround(line(read(11_000)))).toBe(false);
      // The elevations are kept, for exports and for whoever wants to read them.
      expect(line(read(2500)).positions.map((p) => p.height)).toEqual([2500, 2500]);
    });

  it('KML: a shape lies on the ground unless its altitude mode lifts it', () => {
    for (const shape of ['LineString', 'Polygon']) {
      const clamped = (mode: string) => (kmlToItems(kmlShape(mode, shape))[0] as LineItem).clampToGround;
      expect(clamped('')).toBe(true);
      expect(clamped('<altitudeMode>clampToGround</altitudeMode>')).toBe(true);
      expect(clamped('<gx:altitudeMode>clampToSeaFloor</gx:altitudeMode>')).toBe(true);
      expect(clamped('<altitudeMode>absolute</altitudeMode>')).toBeUndefined();
      expect(clamped('<altitudeMode>relativeToGround</altitudeMode>')).toBeUndefined();
    }
  });

  it('says nothing about lines without heights, which lie on the ground anyway', () => {
    const flat = line(geoJsonToItems({ type: 'LineString', coordinates: [[7.7, 46], [7.8, 46.1]] }));
    expect(flat).not.toHaveProperty('clampToGround');
    expect(liesOnGround(flat)).toBe(true);
  });
});

describe('pins', () => {
  it('stand on the ground when their file gives an elevation', () => {
    const at = (height?: number) => storyToCzml(storyOf([
      { id: 'm', type: 'marker', position: { lat: 46, lon: 7.7, height } },
    ])).czml[1]!.point as { heightReference?: string };
    expect(at(2500).heightReference).toBe('CLAMP_TO_GROUND');
    expect(at()).not.toHaveProperty('heightReference');
    expect(at(11_000)).not.toHaveProperty('heightReference');
  });
});

describe('the KML export', () => {
  const track = (step: number, height: number): Item => ({
    id: 't', type: 'track', path: [0, 1, 2].map((i) => ({ lat: 46 + i * step, lon: 7.7, height, time: `2026-01-01T09:0${i}:00Z` })),
  });

  it('puts a walk on the ground and keeps its elevations', () => {
    const kml = storyToKml(storyOf([track(0.001, 2500)]));
    expect(kml).toContain('<altitudeMode>clampToGround</altitudeMode>');
    expect(kml).toContain('<gx:coord>7.7 46 2500</gx:coord>');
    const route = storyToKml(storyOf(gpxToItems(gpxRoute(2500))));
    expect(route).toContain('<altitudeMode>clampToGround</altitudeMode>');
    expect(route).toContain('7.7,46,2500');
  });

  it('leaves a flight in the air', () => {
    expect(storyToKml(storyOf([track(0.1, 11_000)]))).toContain('<altitudeMode>absolute</altitudeMode>');
  });
});
