/** Local public data is independent from a visit and can never supply a location for it. */
type LonLat = [number, number];
export type PublicShape = { type: 'Point'; coordinates: LonLat } | { type: 'LineString'; coordinates: LonLat[] };
export type PublicLayer = {
  attribution: string;
  shapes: PublicShape[];
  featureCount: number;
  validity?: { from?: number; to?: number };
};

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

// A date denotes a whole UTC day. Instants must be UTC and exactly representable in milliseconds.
function boundary(value: unknown, end: boolean): number {
  check(typeof value === 'string' && !value.startsWith('0000') &&
    /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)?$/.test(value));
  const instant = value.length === 10 ? value + (end ? 'T23:59:59.999Z' : 'T00:00:00Z') : value;
  const ms = Date.parse(instant);
  check(Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === instant.slice(0, 19));
  return ms;
}

function rejectNestedBounds(input: unknown) {
  if (input && typeof input === 'object') check(!('validFrom' in input || 'validTo' in input));
}

export function layerPause(layer: PublicLayer, captureMs: number | null): string {
  if (!layer.validity) return '';
  if (captureMs === null || !Number.isFinite(captureMs)) return 'Dated layers need capture times for both visits.';
  const { from, to } = layer.validity;
  if ((from !== undefined && captureMs < from) || (to !== undefined && captureMs > to)) {
    return 'This visit falls outside the public layer’s date range.';
  }
  return '';
}

export function layerPeriod(layer: PublicLayer): string {
  if (!layer.validity) return 'Undated context';
  const { from, to } = layer.validity;
  const format = (ms: number) => new Date(ms).toISOString().replace('T', ' ').replace('.000Z', 'Z');
  return ['Valid', from !== undefined && 'from ' + format(from), to !== undefined && 'through ' + format(to)]
    .filter(Boolean).join(' ');
}

/** Accept RFC 7946 coordinates only. Drop properties, links, styles, heights and all other metadata. */
export function readPublicLayer(text: string, credit: string): PublicLayer {
  check(text.length <= byteLimit);
  const source = record(JSON.parse(text));
  check(source.type === 'FeatureCollection' && Array.isArray(source.features) &&
    source.features.length > 0 && source.features.length <= shapeLimit);
  rejectNestedBounds(source.properties);
  const from = 'validFrom' in source ? boundary(source.validFrom, false) : undefined;
  const to = 'validTo' in source ? boundary(source.validTo, true) : undefined;
  check(from === undefined || to === undefined || from <= to);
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
    // Do not silently flatten a per-feature window into an undated collection.
    rejectNestedBounds(feature);
    rejectNestedBounds(feature.properties);
    rejectNestedBounds(feature.geometry);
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
  const layer: PublicLayer = { attribution, shapes, featureCount: source.features.length };
  if (from !== undefined || to !== undefined) layer.validity = { from, to };
  return layer;
}
