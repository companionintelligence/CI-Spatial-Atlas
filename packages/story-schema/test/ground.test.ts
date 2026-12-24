/** A walk at 2,500 m belongs on the map, not 2,500 m above it. Only what flies keeps its height. */
import { describe, expect, it } from 'vitest';
import { geoJsonToItems, gpxToItems, kmlToItems, liesOnGround, storyToCzml, storyToKml } from '../src/index.js';
import type { GeoPoint, Item, Story } from '../src/index.js';
import { simplified } from '../src/ground.js';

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

describe('a way with only the points that it needs', () => {
  const at = (lat: number, lon: number, height?: number): GeoPoint => ({ lat, lon, height });
  const every = (count: number, place: (i: number) => GeoPoint) => Array.from({ length: count }, (_, i) => place(i));

  it('keeps its ends and its corners', () => {
    const corner = every(21, (i) => (i < 10 ? at(46, 7.7 + i / 10_000) : at(46 + (i - 10) / 10_000, 7.701)));
    expect(simplified(corner, 1)).toEqual([corner[0], corner[10], corner[20]]);
    expect(simplified(corner.slice(0, 1), 1)).toEqual(corner.slice(0, 1));
    expect(simplified(corner.slice(0, 2), 1)).toEqual(corner.slice(0, 2));
  });

  it('leaves nothing out that is farther beside it than allowed', () => {
    const flat = ({ lat, lon }: GeoPoint) => [lon * 111_320 * Math.cos(46 * Math.PI / 180), lat * 111_320] as const;
    const beside = (place: GeoPoint, from: GeoPoint, to: GeoPoint) => {
      const [[x, y], [ax, ay], [bx, by]] = [flat(place), flat(from), flat(to)];
      const along = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
      return Math.hypot(x - ax - along * (bx - ax), y - ay - along * (by - ay));
    };
    const winding = every(2_000, (i) => at(46 + i * 0.00005, 7.7 + Math.sin(i / 40) * 0.001 + Math.sin(i * 1.7) * 0.000005));
    for (const metres of [1, 4, 30]) {
      const line = simplified(winding, metres);
      expect(line.length).toBeLessThan(winding.length / 2);
      let leg = 1;
      for (const place of winding) {
        expect(beside(place, line[leg - 1]!, line[leg]!)).toBeLessThan(metres * 1.05);
        if (place === line[leg] && leg < line.length - 1) leg += 1;
      }
    }
  });

  it('comes back the way it went, and crosses the date line and a pole', () => {
    const back = every(101, (i) => at(46, 7.7 + (i < 50 ? i : 100 - i) / 10_000));
    expect(simplified(back, 1)).toEqual([back[0], back[50], back[100]]);
    const west = every(101, (i) => at(10, i < 50 ? 179.995 + i / 10_000 : -180 + (i - 50) / 10_000));
    expect(simplified(west, 1)).toEqual([west[0], west[100]]);
    const north = every(101, (i) => (i < 50 ? at(89.995 + i / 10_000, 10) : at(90 - (i - 50) / 10_000, -170)));
    expect(simplified(north, 1)).toEqual([north[0], north[100]]);
  });

  it('follows the Earth along a parallel, and a flight up and down', () => {
    const parallel = simplified(every(901, (i) => at(49, i / 10)), 1);
    expect(parallel.length).toBeGreaterThan(600);
    const flight = every(201, (i) => at(46, 7 + i / 10_000, Math.min(i, 200 - i) * 10));
    expect(simplified(flight, 1)).toEqual([flight[0], flight[100], flight[200]]);
  });

  it('is found at once when there is a corner at every point', () => {
    const saw = every(100_000, (i) => at(40 + i / 10_000, i % 2 ? 7.0001 : 7));
    expect(simplified(saw, 1)).toHaveLength(saw.length);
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
