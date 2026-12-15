/**
 * A bounded slice of Companion Memory's located events. Query parameters are
 * untrusted input: reject a malformed filter instead of silently widening the
 * request to a person's whole history.
 */
export interface MemoryScope {
  startTime?: string;
  endTime?: string;
  /** [west, south, east, north], in degrees. */
  bbox?: [number, number, number, number];
  maxItems?: number;
}

const MAX_ITEMS = 2000;

function dateAt(value: string, end: boolean): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
    return `${value}T${end ? '23:59:59.999' : '00:00:00.000'}Z`;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const parsed = new Date(ms).toISOString();
  return parsed.slice(0, 19) === value.slice(0, 19) ? parsed : null;
}

/** Throw a user-facing error for an invalid filter; never issue an unfiltered fallback. */
export function memoryScopeFromSearch(search: string): MemoryScope {
  const params = new URLSearchParams(search);
  const scope: MemoryScope = {};
  const start = params.get('memoryStart');
  const end = params.get('memoryEnd');
  const bbox = params.get('memoryBbox');
  const limit = params.get('memoryLimit');

  if (start !== null) {
    scope.startTime = dateAt(start, false) ?? undefined;
    if (!scope.startTime) throw new Error('memoryStart must be a valid UTC date or timestamp.');
  }
  if (end !== null) {
    scope.endTime = dateAt(end, true) ?? undefined;
    if (!scope.endTime) throw new Error('memoryEnd must be a valid UTC date or timestamp.');
  }
  if (scope.startTime && scope.endTime && scope.startTime > scope.endTime) {
    throw new Error('memoryStart must be before memoryEnd.');
  }

  if (bbox !== null) {
    const parts = bbox.split(',');
    if (parts.length !== 4 || parts.some((p) => !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(p.trim()))) {
      throw new Error('memoryBbox must be west,south,east,north in degrees.');
    }
    const values = parts.map(Number) as [number, number, number, number];
    const [west, south, east, north] = values;
    if (!values.every(Number.isFinite) || west < -180 || east > 180 || south < -90 || north > 90 ||
        west >= east || south >= north) {
      throw new Error('memoryBbox must be a valid west,south,east,north rectangle.');
    }
    scope.bbox = values;
  }

  if (limit !== null) {
    if (!/^[1-9]\d*$/.test(limit) || Number(limit) > MAX_ITEMS) {
      throw new Error(`memoryLimit must be an integer from 1 to ${MAX_ITEMS}.`);
    }
    scope.maxItems = Number(limit);
  }
  return scope;
}
