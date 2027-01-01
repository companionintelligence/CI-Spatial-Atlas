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

export const MEMORY_CONNECTION_REQUIRED = 'Connect to open this Memory selection.';

export function hasMemorySelection(search: string): boolean {
  const params = new URLSearchParams(search);
  return ['memoryStart', 'memoryEnd', 'memoryLimit', 'memoryBbox', 'memoryZone'].some(key => params.has(key));
}

const calendarDate = /^\d{4}-\d{2}-\d{2}$/;

/** Search for the first instant of a civil date, not midnight plus a fixed offset.
 * Midnight itself may be missing. When a whole day was skipped the two bounds
 * coincide and the link must not silently select the following date. */
function localBound(ms: number, zone: string, end: boolean): string | null {
  let calendar: Intl.DateTimeFormat;
  try {
    calendar = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', era: 'short',
    });
  } catch {
    throw new Error('Choose a valid time zone for this Memory selection.');
  }
  const wallDay = (instant: number) => {
    const parts: Record<string, string> = {};
    for (const item of calendar.formatToParts(instant)) parts[item.type] = item.value;
    const date = new Date(0);
    date.setUTCFullYear(parts.era === 'BC' ? 1 - Number(parts.year) : Number(parts.year), Number(parts.month) - 1, Number(parts.day));
    return date.getTime();
  };
  const day = 86_400_000;
  let low = ms - day, high = ms + 2 * day;
  while (low < high) {
    const mid = low + Math.floor((high - low) / 2);
    const date = wallDay(mid);
    if (date < ms || (end && date === ms)) low = mid + 1;
    else high = mid;
  }
  const bound = end ? low - 1 : low;
  if (wallDay(bound) !== ms) throw new Error('This calendar day did not occur in the selected time zone.');
  const iso = new Date(bound).toISOString();
  return iso.length === 24 ? iso : null;
}

function dateAt(value: string, end: boolean, zone: string): string | null {
  if (calendarDate.test(value)) {
    const ms = Date.parse(`${value}T00:00:00.000Z`);
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value) return null;
    if (zone !== 'UTC') return localBound(ms, zone, end);
    return `${value}T${end ? '23:59:59.999' : '00:00:00.000'}Z`;
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const parsed = new Date(ms).toISOString();
  return parsed.slice(0, 19) === value.slice(0, 19) ? parsed : null;
}

/**
 * From the first instant of one calendar day to the last instant of another, in a time zone: what somebody means
 * who picks "1 to 9 June". Throws a user-facing error for a date that is not one, or a last day before the first.
 */
export function daysSpan(first: string, last: string, zone: string): { start: string; end: string } {
  if (!calendarDate.test(first) || !calendarDate.test(last)) throw new Error('Choose a first and a last day.');
  const start = dateAt(first, false, zone);
  const end = dateAt(last, true, zone);
  if (!start || !end) throw new Error('Choose a first and a last day.');
  if (start > end) throw new Error('The first day must come before the last one.');
  return { start, end };
}

/** Throw a user-facing error for an invalid filter; never issue an unfiltered fallback. */
export function memoryScopeFromSearch(search: string): MemoryScope {
  const params = new URLSearchParams(search);
  const scope: MemoryScope = {};
  const start = params.get('memoryStart');
  const end = params.get('memoryEnd');
  const bbox = params.get('memoryBbox');
  const limit = params.get('memoryLimit');
  // Date-only links from earlier versions denote UTC days. An explicit IANA
  // zone makes a day portable between devices. A timestamp is already exact.
  const zone = params.get('memoryZone') ?? 'UTC';
  if (params.has('memoryZone') && !(calendarDate.test(start ?? '') || calendarDate.test(end ?? ''))) {
    throw new Error('A Memory time zone needs a calendar date.');
  }

  if (start !== null) {
    scope.startTime = dateAt(start, false, zone) ?? undefined;
    if (!scope.startTime) throw new Error('memoryStart must be a valid UTC date or timestamp.');
  }
  if (end !== null) {
    scope.endTime = dateAt(end, true, zone) ?? undefined;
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
