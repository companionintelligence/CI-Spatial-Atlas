/** Local public data is independent from a visit and can never supply a location for it. */
type LonLat = [number, number];
export type PublicShape = { type: 'Point'; coordinates: LonLat } | { type: 'LineString'; coordinates: LonLat[] };
export type PublicLayer = { attribution: string; shapes: PublicShape[]; featureCount: number };

export const byteLimit = 2_000_000;
const shapeLimit = 1000;
const vertexLimit = 10000;

function check(valid: unknown): asserts valid {
  if (!valid) throw new Error('Invalid or unsupported public layer');
}

function record(input: unknown): Record<string, unknown> {
  check(input && typeof input === 'object' && !Array.isArray(input) && !('crs' in input));
  return input as Record<string, unknown>;
}

/** Accept RFC 7946 coordinates only. Drop properties, links, styles, heights and all other metadata. */
export function readPublicLayer(text: string, credit: string): PublicLayer {
  check(text.length <= byteLimit);
  const source = record(JSON.parse(text));
  check(source.type === 'FeatureCollection' && Array.isArray(source.features) &&
    source.features.length > 0 && source.features.length <= shapeLimit);
  const credits = new Set([typeof source.attribution === 'string' ? source.attribution.trim() : '', credit.trim()]);
  credits.delete('');
  check(credits.size > 0);
  for (const note of credits) check(note.length <= 240 && !/[\p{Cc}\p{Cf}]/u.test(note));
  const attribution = [...credits].join(' · ');

  const shapes: PublicShape[] = [];
  let vertices = 0;
  const point = (value: unknown): LonLat => {
    check(++vertices <= vertexLimit && Array.isArray(value) &&
      (value.length === 2 || value.length === 3) && value.every(Number.isFinite));
    const [lng, lat] = value;
    check(Math.abs(lng) <= 180 && Math.abs(lat) <= 90);
    return [lng, lat];
  };
  const line = (value: unknown, ring: boolean) => {
    check(Array.isArray(value) && value.length >= (ring ? 4 : 2));
    const coordinates = value.map(point);
    const first = coordinates[0], last = coordinates[coordinates.length - 1];
    if (ring) check(first[0] === last[0] && first[1] === last[1]);
    // Split antimeridian crossings in the source, as RFC 7946 recommends.
    for (let i = 1; i < coordinates.length; i++) {
      check(Math.abs(coordinates[i][0] - coordinates[i - 1][0]) <= 180);
    }
    shapes.push({ type: 'LineString', coordinates });
  };
  const parts = (value: unknown, apply: (part: unknown) => void) => {
    check(Array.isArray(value) && value.length);
    for (const part of value) {
      check(shapes.length < shapeLimit);
      apply(part);
    }
  };
  const polygon = (value: unknown) => parts(value, ring => line(ring, true));
  for (const input of source.features) {
    const feature = record(input);
    check(feature.type === 'Feature' && shapes.length < shapeLimit);
    const { type, coordinates } = record(feature.geometry);
    switch (type) {
      case 'Point': shapes.push({ type, coordinates: point(coordinates) }); break;
      case 'MultiPoint': parts(coordinates, p => shapes.push({ type: 'Point', coordinates: point(p) })); break;
      case 'LineString': line(coordinates, false); break;
      case 'MultiLineString': parts(coordinates, path => line(path, false)); break;
      case 'Polygon': polygon(coordinates); break;
      case 'MultiPolygon': parts(coordinates, polygon); break;
      default: throw new Error('Unsupported geometry');
    }
  }
  return { attribution, shapes, featureCount: source.features.length };
}
