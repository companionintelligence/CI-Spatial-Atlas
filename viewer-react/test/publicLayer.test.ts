import { describe, expect, it } from 'vitest';
import { Cartesian3, Color, EntityCollection, JulianDate } from 'cesium';
import { addPublicContext } from '../src/spatial/roomGlobe.js';
import { layerPause, readPublicLayer } from '../src/spatial/publicLayer.js';

const collection = (...geometries: unknown[]) => JSON.stringify({
  type: 'FeatureCollection', attribution: 'City · public domain',
  features: geometries.map(geometry => ({
    type: 'Feature', geometry, properties: { icon: 'https://example.invalid/track', description: '<script>bad()</script>' },
  })),
});
const point = { type: 'Point', coordinates: [7, 42, 33] };
const ring = [[7, 42], [7, 43], [8, 42], [7, 42]];

describe('review public layer', () => {
  it('puts public shapes in a transient set without importing styles, links or descriptions', () => {
    const entities = new EntityCollection();
    const time = JulianDate.now();
    addPublicContext(entities, readPublicLayer(collection(point, { type: 'Polygon', coordinates: [ring] }), ''));
    expect(entities.values).toHaveLength(2);
    const [pin, path] = entities.values;
    expect(pin.point?.color?.getValue(time)).toEqual(Color.GOLD);
    expect(pin.position?.getValue(time)).toEqual(Cartesian3.fromDegrees(7, 42, 1));
    expect(pin.description).toBeUndefined();
    expect(pin.billboard).toBeUndefined();
    expect(path.polyline?.positions?.getValue(time)).toHaveLength(4);
    expect(path.polyline?.clampToGround?.getValue(time)).toBe(true);
  });

  it('keeps public points and outlines only, with plain-text attribution', () => {
    const layer = readPublicLayer(collection(point, { type: 'Polygon', coordinates: [ring] }), '');
    expect(layer).toEqual({
      attribution: 'City · public domain', featureCount: 2,
      shapes: [{ type: 'Point', coordinates: [7, 42] }, { type: 'LineString', coordinates: ring }],
    });
    expect(readPublicLayer(collection(point), '  Map office  ').attribution).toBe('City · public domain · Map office');
  });

  it('uses inclusive UTC dates and exact instants, including one-sided bounds', () => {
    const read = (bounds: object) => readPublicLayer(JSON.stringify({ ...JSON.parse(collection(point)), ...bounds }), '');
    const day = read({ validFrom: '2024-02-29', validTo: '2024-02-29' });
    const start = Date.parse('2024-02-29T00:00:00Z');
    const end = Date.parse('2024-02-29T23:59:59.999Z');
    expect(layerPause(day, start - 1)).toContain('outside');
    expect(layerPause(day, start)).toBe('');
    expect(layerPause(day, end)).toBe('');
    expect(layerPause(day, end + 1)).toContain('outside');
    expect(layerPause(day, null)).toContain('capture times');
    expect(layerPause(day, NaN)).toContain('capture times');
    expect(layerPause(read({}), null)).toBe('');
    const instant = read({ validFrom: '2024-02-29T00:00:00.1Z', validTo: '2024-02-29T00:00:00.100Z' });
    expect(layerPause(instant, start + 100)).toBe('');
    expect(layerPause(instant, start + 101)).toContain('outside');
    expect(layerPause(read({ validFrom: '2024-02-29T00:00:00Z' }), end + 1)).toBe('');
    expect(layerPause(read({ validTo: '2024-02-29' }), start - 1)).toBe('');
  });

  it('rejects malformed UTC bounds, inverted windows and ambiguous feature dates', () => {
    const raw = JSON.parse(collection(point));
    const reject = (patch: object) => expect(() => readPublicLayer(JSON.stringify({ ...raw, ...patch }), '')).toThrow();
    for (const invalid of [null, 0, {}, '', '0000-01-01', '2023-02-29', '2024-02-30T12:00:00Z',
      '2024-02-29T12:00:00', '2024-02-29T12:00:00+00:00', '2024-02-29T24:00:00Z', '2024-02-29T00:00:00.0001Z']) {
      reject({ validFrom: invalid });
      reject({ validTo: invalid });
    }
    reject({ validFrom: '2024-02-29', validTo: '2024-02-28' });
    const window = { validFrom: '2024-02-29' };
    reject({ properties: window });
    for (const patch of [window, { properties: window }, { geometry: { ...point, ...window } }]) {
      reject({ ...window, features: [raw.features[0], { ...raw.features[0], ...patch }] });
    }
  });

  it('flattens multi-geometries while preserving holes', () => {
    const multi = collection({ type: 'MultiPoint', coordinates: [[1, 2], [3, 4]] },
      { type: 'MultiLineString', coordinates: [ring] }, { type: 'MultiPolygon', coordinates: [[[...ring], ring]] });
    expect(readPublicLayer(multi, '').shapes.map(s => s.type)).toEqual(['Point', 'Point', 'LineString', 'LineString', 'LineString']);
  });

  it('rejects incomplete attribution, incompatible coordinate systems and partially invalid datasets', () => {
    for (const invalid of [
      'https://example.invalid/data', collection(), collection(point).replace('City · public domain', ' '),
      collection(point).replace('City · public domain', 'X'.repeat(241)), collection(point).replace('City', '\u202e'),
      collection(point, { ...point, crs: 'EPSG:3857' }), collection(point, { type: 'LineString', coordinates: [[1, 2]] }),
      collection(point, { type: 'Polygon', coordinates: [[[7, 42], [7, 43], [8, 42], [7, 43]]] }),
      collection({ type: 'LineString', coordinates: [[179, 3], [-179, 4]] }),
      ...[[181, 1], [0, 91], ['1', 2], [1], [0, 0, null]].map(coordinates => collection(point, { ...point, coordinates })),
    ]) expect(() => readPublicLayer(invalid, '')).toThrow();
  });

  it('bounds total shape and vertex counts including nested geometry', () => {
    expect(() => readPublicLayer(collection({ type: 'MultiPoint', coordinates: Array(1001).fill([1, 2]) }), '')).toThrow();
    expect(() => readPublicLayer(collection(point, { type: 'LineString', coordinates: Array(10000).fill([1, 2]) }), '')).toThrow();
  });
});
