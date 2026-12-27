import { describe, expect, it } from 'vitest';
import { Cartesian3, Color, EntityCollection, JulianDate } from 'cesium';
import { addPublicContext } from '../src/spatial/roomGlobe.js';
import { readPublicLayer } from '../src/spatial/publicLayer.js';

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
