import { describe, it, expect } from 'vitest';
import { geoJsonToItems, geoJsonToStory, storyToCzml, validateStory } from '../src/index.js';
import type { Item } from '../src/index.js';
import geometry from './fixtures/geometry.geojson.json';

const byId = (items: Item[], id: string): Item => {
  const found = items.find((i) => i.id === id);
  if (!found) throw new Error(`no item ${id} in ${items.map((i) => i.id).join(', ')}`);
  return found;
};

describe('geoJsonToItems — every geometry type', () => {
  const items = geoJsonToItems(geometry);

  it('maps each of the seven geometry types onto canonical items', () => {
    // Point, MultiPoint(2), LineString, MultiLineString(2), Polygon,
    // MultiPolygon(2), GeometryCollection(point + line) = 11.
    // The null-geometry attribute row contributes nothing.
    expect(items.map((i) => `${i.id}:${i.type}`)).toEqual([
      'praca:marker',
      'gj_1:marker',
      'gj_1-1:marker',
      'gj_2:line',
      'gj_3:line',
      'gj_3-1:line',
      'gj_4:polygon',
      'gj_5:polygon',
      'gj_5-1:polygon',
      'gj_6:marker',
      'gj_6-1:line',
    ]);
  });

  it('reads [lon, lat, height] in that order — not lat first', () => {
    const praca = byId(items, 'praca');
    // Praça do Comércio is at 38.7°N, 9.1°W. Swapped, it lands off Somalia.
    expect(praca.type).toBe('marker');
    expect((praca as Extract<Item, { type: 'marker' }>).position).toEqual({ lat: 38.7077, lon: -9.1366, height: 12 });
  });

  it('maps properties onto title/description/tags/time', () => {
    const praca = byId(items, 'praca');
    expect(praca.title).toBe('Praça do Comércio');
    expect(praca.description).toBe('Where the walk started.');
    expect(praca.tags).toEqual(['lisbon', 'square']);
    expect(praca.time).toEqual({ at: '2026-05-09T09:00:00Z' });
    // `name` is the fallback title key, and a start/end pair becomes an interval.
    expect(byId(items, 'gj_2').time).toEqual({ start: '2026-05-09T10:00:00Z', end: '2026-05-09T10:45:00Z' });
  });

  it('honours simplestyle stroke/fill properties', () => {
    const tram = byId(items, 'gj_2') as Extract<Item, { type: 'line' }>;
    expect(tram.color).toBe('#ffcc00');
    expect(tram.width).toBe(4);

    const castelo = byId(items, 'gj_4') as Extract<Item, { type: 'polygon' }>;
    expect(castelo.fillColor).toBe('#33cc99');
    expect(castelo.fillOpacity).toBe(0.35);
    expect(castelo.outlineColor).toBe('#116644');
    expect(castelo.outlineWidth).toBe(2);

    // "3c9" — the `#`-less CSS shorthand plenty of producers emit.
    expect((byId(items, 'gj_1') as Extract<Item, { type: 'marker' }>).color).toBe('#3c9');
  });

  it('splits a Polygon into outer ring + holes and drops the closing vertex', () => {
    const castelo = byId(items, 'gj_4') as Extract<Item, { type: 'polygon' }>;
    // The fixture ring has 5 positions; the 5th repeats the 1st.
    expect(castelo.positions).toHaveLength(4);
    expect(castelo.positions[0]).not.toEqual(castelo.positions[castelo.positions.length - 1]);
    expect(castelo.holes).toHaveLength(1);
    expect(castelo.holes![0]).toHaveLength(4);
  });

  it('keeps fill-opacity 0 rather than treating it as absent', () => {
    // 0 is "outline only", not "unset" — a `||` default would silently fill it.
    expect((byId(items, 'gj_5') as Extract<Item, { type: 'polygon' }>).fillOpacity).toBe(0);
  });

  it.each([50, '80', -1])('ignores the fill opacity %j, which no story can have', (value) => {
    const ring = [[1, 2], [3, 4], [5, 6], [1, 2]];
    const story = geoJsonToStory({ type: 'Feature', properties: { 'fill-opacity': value }, geometry: { type: 'Polygon', coordinates: [ring] } });
    expect((story.items![0] as Extract<Item, { type: 'polygon' }>).fillOpacity).toBeUndefined();
  });

  it('flattens a GeometryCollection into one item per member', () => {
    expect(byId(items, 'gj_6').type).toBe('marker');
    expect(byId(items, 'gj_6-1').type).toBe('line');
    expect(byId(items, 'gj_6').title).toBe('Mixed bag');
  });
});

describe('geoJsonToItems — shapes other than a FeatureCollection', () => {
  it('accepts a bare geometry with no Feature wrapper', () => {
    const items = geoJsonToItems({ type: 'LineString', coordinates: [[1, 2], [3, 4]] });
    expect(items).toHaveLength(1);
    expect((items[0] as Extract<Item, { type: 'line' }>).positions).toEqual([
      { lat: 2, lon: 1 },
      { lat: 4, lon: 3 },
    ]);
  });

  it('skips malformed features instead of failing the whole import', () => {
    const items = geoJsonToItems({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: ['x', 'y'] } },
        { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[1, 2]] } },
        { type: 'Feature', properties: {}, geometry: { type: 'Sphere', coordinates: [1, 2] } },
        { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0]!.type).toBe('marker');
  });

  const linePositions = (coordinates: number[][]) =>
    (geoJsonToItems({ type: 'LineString', coordinates })[0] as Extract<Item, { type: 'line' }>).positions;

  it.each<[string, number[][], number[]]>([
    ['the date line to the east', [[179, -17], [181, -16.5], [188.3, -13.8]], [179, -179, -171.7]],
    ['the date line to the west', [[-179, -17], [-181, -16.5]], [-179, 179]],
    ['Greenwich, counted from 0 to 360', [[350, 10], [370, 11]], [-10, 10]],
  ])('keeps every point of a line over %s', (_, coordinates, longitudes) => {
    expect(linePositions(coordinates)).toEqual(coordinates.map(([, lat], i) => ({ lat, lon: expect.closeTo(longitudes[i]!, 9) })));
  });

  it('leaves out a point that is not on the globe, and joins the two beside it', () => {
    expect(linePositions([[1, 2], [1288589.9, 6129702.1], [3, 4, -32768]])).toEqual([{ lat: 2, lon: 1 }, { lat: 4, lon: 3 }]);
  });

  it('says so when no place of a file is on the globe', () => {
    const metres = { type: 'Point', coordinates: [691607.9, 5334760.4] };
    expect(() => geoJsonToItems({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: metres }] })).toThrow(/on the globe/);
    expect(() => geoJsonToItems({ type: 'GeometryCollection', geometries: [metres] })).toThrow(/on the globe/);
    // Sydney, with its latitude first.
    expect(() => geoJsonToItems({ type: 'LineString', coordinates: [[-33.87, 151.21], [-33.86, 151.2]] })).toThrow(/on the globe/);
  });

  it('puts an area whose points have elevations on the ground, and leaves one in the air there', () => {
    const area = (height: number) => geoJsonToItems({
      type: 'Polygon', coordinates: [[[7.7, 46, height], [7.8, 46, height + 20], [7.8, 46.1, height + 40], [7.7, 46, height]]],
    })[0] as Extract<Item, { type: 'polygon' }>;
    expect(area(1600)).toMatchObject({ clampToGround: true, positions: [{ height: 1600 }, { height: 1620 }, { height: 1640 }] });
    expect(area(11_000).clampToGround).toBeUndefined();
  });

  it('reads the first property that is a date', () => {
    const time = (properties: object) => geoJsonToItems({ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] }, properties })[0]!.time;
    expect(time({ time: '10:30', date: '2024-05-01' })).toEqual({ at: '2024-05-01' });
    // The hour as digits, as the tracks of storms have it.
    for (const hour of ['1200', '1200Z', '1800 UTC']) expect(time({ time: hour, date: '2005-08-28' }), hour).toEqual({ at: '2005-08-28' });
    expect(time({ start_time: '0900', end_time: '1730', date: '2024-05-01' })).toEqual({ at: '2024-05-01' });
    expect(time({ time: '1912' })).toEqual({ at: '1912' });
    expect(time({ start: '1912', end: '1915', date: '2024-05-01' })).toEqual({ start: '1912', end: '1915' });
    expect(time({ start: '0001-01-01T00:00:00Z', end: '1945' })).toEqual({ at: '1945' });
    expect(time({ start: 'Pier 39', end: 'Stop 7' })).toBeUndefined();
    expect(time({ date: '0000-00-00 00:00:00' })).toBeUndefined();
  });

  it('takes the year of a feature that has no other date', () => {
    const time = (properties: object) => geoJsonToItems({ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] }, properties })[0]!.time;
    expect([{ year: 1923 }, { year: '1923' }].map(time)).toEqual([{ at: '1923' }, { at: '1923' }]);
    expect(time({ year: 1923, date: '1923-03-19' })).toEqual({ at: '1923-03-19' });
    expect([{ year: 23 }, { year: 19230 }, { year: '1923 or so' }, { year: null }].map(time)).toEqual(Array(4).fill(undefined));
  });

  it('reads a date in milliseconds, and no other number', () => {
    const time = (value: number) => geoJsonToItems({ type: 'Feature', geometry: { type: 'Point', coordinates: [1, 2] }, properties: { time: value } })[0]!.time;
    expect([1714557600000, -3786825600000].map(time)).toEqual([{ at: '2024-05-01T10:00:00.000Z' }, { at: '1850-01-01T00:00:00.000Z' }]);
    expect([0, 1030, 1850, 20240501, 20240501100000, 1e99, -1e99].map(time)).toEqual(Array(7).fill(undefined));
  });

  it('names the saved places of Google Takeout, and leaves out the ones without a location', () => {
    const saved = (coordinates: number[], properties: object) => ({ type: 'Feature', geometry: { type: 'Point', coordinates }, properties });
    const items = geoJsonToItems({
      type: 'FeatureCollection',
      features: [
        saved([8.54, 47.37], { google_maps_url: 'http://maps.google.com/?cid=1', location: { address: 'Bahnhofstrasse 1, Zürich', name: 'Café' } }),
        saved([8.55, 47.38], { google_maps_url: 'http://maps.google.com/?cid=2', location: { address: 'Bahnhofstrasse 2, Zürich' } }),
        saved([0, 0], { google_maps_url: 'http://maps.google.com/?cid=3', Comment: 'No location information is available for this saved place' }),
        // As it was some years ago.
        saved([8.56, 47.39], { 'Google Maps URL': 'http://maps.google.com/?cid=4', Location: { Address: 'Zürich' }, Title: 'Museum' }),
        saved([0, 0], { name: 'Where the equator meets Greenwich' }),
      ],
    });
    expect(items.map((i) => i.title)).toEqual(['Café', 'Bahnhofstrasse 2, Zürich', 'Museum', 'Where the equator meets Greenwich']);
  });

  it('shows the words of a description that is HTML, and leaves other text alone', () => {
    const description = (text: string): string | undefined => geoJsonToItems({
      type: 'Feature', properties: { description: text }, geometry: { type: 'Point', coordinates: [1, 2] },
    })[0]!.description;
    expect(description('<b>Tower</b><br>Tom &amp; Jerry')).toBe('Tower\nTom & Jerry');
    expect(description('a < b & c > d <3\nTom &amp; <john@example.com>')).toBe('a < b & c > d <3\nTom &amp; <john@example.com>');
    expect(description('<img src="https://example.com/a.jpg">')).toBeUndefined();
  });

  it('opens a file whose features all have the same id', () => {
    const feature = { type: 'Feature', id: 'x', properties: {}, geometry: { type: 'Point', coordinates: [1, 2] } };
    const ids = geoJsonToItems({ type: 'FeatureCollection', features: Array(50_000).fill(feature) }).map((i) => i.id);
    expect(ids.slice(0, 3)).toEqual(['x', 'x__2', 'x__3']);
    expect(new Set(ids).size).toBe(50_000);
  });

  it('returns [] for a document that is not GeoJSON at all', () => {
    expect(geoJsonToItems(null)).toEqual([]);
    expect(geoJsonToItems({ hello: 'world' })).toEqual([]);
  });
});

describe('geoJsonToStory', () => {
  const story = geoJsonToStory(geometry);

  it('produces a story that validates against the canonical schema', () => {
    expect(validateStory(story).valid).toBe(true);
    expect(story.title).toBe('Lisbon field notes');
    expect(story.scenes).toEqual([]);
    expect(story.provenance?.kind).toBe('import');
  });

  it('leaves the clock to be derived rather than inventing a timeline', () => {
    expect(story.timeline).toBeUndefined();
  });

  it('renders the imported geometry through the CZML path', () => {
    const { czml } = storyToCzml(story);
    const line = czml.find((p) => p.id === 'gj_2');
    expect((line?.polyline as { width: number }).width).toBe(4);

    const polygon = czml.find((p) => p.id === 'gj_4');
    const poly = polygon?.polygon as { holes?: { cartographicDegrees: number[][] }; material: unknown };
    expect(poly.holes?.cartographicDegrees).toHaveLength(1);
    // #33cc99 at 0.35 → rgba(51, 204, 153, 89).
    expect(poly.material).toEqual({ solidColor: { color: { rgba: [51, 204, 153, 89] } } });

    // fill-opacity 0 must reach Cesium as `fill: false`, not as a default fill.
    expect((czml.find((p) => p.id === 'gj_5')?.polygon as { fill: boolean }).fill).toBe(false);
  });
});
