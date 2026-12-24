import lookup from '@photostructure/tz-lookup';

// Look up the photo's zone on-device. No coordinates are sent to a time service.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string) {
  let formatter = clocks.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, month: '2-digit', day: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      timeZoneName: 'short', era: 'short',
    });
    clocks.set(zone, formatter);
  }
  return formatter;
}

export function photoZone(lat?: number, lon?: number) {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
  try {
    const zone = lookup(lat, lon);
    clock(zone);
    return zone;
  } catch { return; }
}

const DAY = 86_400_000;
// Callers probe a day either side, so stay that far inside what a Date can hold.
const usable = (ms: number) => Math.abs(ms) <= 8.64e15 - 2 * DAY;

/** `Date.UTC` that takes years 0–99 as written rather than as 1900-something. */
function utc(year: number, month: number, day: number, hour = 0, minute = 0, second = 0) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  date.setUTCHours(hour, minute, second, 0);
  return date.getTime();
}

export function civilTime(ms: number, zone: string) {
  const parts: Record<string, string> = {};
  for (const part of clock(zone).formatToParts(ms)) parts[part.type] = part.value;
  const { era, year, month, day, hour, minute, second } = parts;
  const bc = era?.startsWith('B');
  // Built from the fields: a year under 1000 or over 9999 is not a string Date reads.
  const wall = utc(bc ? 1 - Number(year) : Number(year), Number(month) - 1, Number(day),
    Number(hour), Number(minute), Number(second));
  const stamp = new Date(wall).toISOString().slice(0, 16);
  const offset = wall - Math.floor(ms / 1000) * 1000;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return {
    stamp, offset, zoneLabel: parts.timeZoneName || zone,
    whenDate: months[Number(month) - 1] + ' ' + Number(day) + ', ' + year + (bc ? ' BC' : ''),
    whenTime: (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) < 12 ? ' AM' : ' PM'),
  };
}

// The input is a camera's calendar fields encoded as UTC. Check both sides
// of a clock change. Never silently roll through a gap or pick one of two
// instants in a repeated hour. Preserve seconds and fractional milliseconds.
export function cameraInstant(wall: number, zone: string) {
  if (!usable(wall)) return null;
  const offsets = new Set([-DAY, 0, DAY].map(delta => civilTime(wall + delta, zone).offset));
  const matches = [...offsets].filter(offset => civilTime(wall - offset, zone).offset === offset);
  return matches.length === 1 ? wall - matches[0]! : null;
}

/** A story's clock at this point, as calendar fields encoded as UTC: the civil
 * zone there, else local solar time, which is UTC without a longitude. */
export function wallAtPlace(ms: number, lat?: number, lon?: number) {
  if (!usable(ms)) return NaN;
  const zone = photoZone(lat, lon);
  return ms + (zone ? civilTime(ms, zone).offset : ((lon ?? 0) / 15) * 3_600_000);
}

/** The instant at which a story's clock at this point reads `wall` (calendar
 * fields encoded as UTC): the civil zone there, else local solar time, which is
 * UTC without a longitude. A time that a clock change skips moves past the gap
 * and a repeated one takes its first occurrence, so neither is lost. */
export function instantAtPlace(wall: number, lat?: number, lon?: number) {
  if (!usable(wall)) return NaN;
  const zone = photoZone(lat, lon);
  if (!zone) return wall - ((lon ?? 0) / 15) * 3_600_000;
  return cameraInstant(wall, zone) ?? wall - civilTime(wall - DAY, zone).offset;
}

export type TimePrecision = 'day' | 'month' | 'year';

// The last instant a four-digit year can name, which is all the globe can read.
const LAST_READABLE = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

const PARTIAL = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const FLOATING = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/** Midday UTC on a date, pulled to that day's edge where the place's own day does
 * not include it (New Zealand, Samoa). The instant is then on that date both in
 * UTC and at the place. Places sharing a date mostly share the instant, and so
 * keep their listed order, but not one as far east as New Zealand. */
function dateInstant(noon: number, lat?: number, lon?: number) {
  const first = instantAtPlace(noon - DAY / 2, lat, lon);
  const last = instantAtPlace(noon + DAY / 2, lat, lon) - 1;
  return Math.min(last, Math.max(first, noon));
}

/** A stored time as the story means it at a place. `Date.parse` reads a bare
 * date as UTC midnight, which is the previous day west of Greenwich, and a time
 * without an offset as the reader's own zone. Here a bare date is a time on that
 * day, and an offset-less time is the clock at the place. */
export function storyInstant(value: string | undefined, lat?: number, lon?: number): { ms: number; precision?: TimePrecision; local?: true } {
  if (!value) return { ms: NaN };
  const partial = PARTIAL.exec(value);
  if (partial) {
    const [, year, month, day] = partial;
    const noon = Date.parse(`${year}-${month ?? '01'}-${day ?? '01'}T12:00:00Z`);
    return { ms: dateInstant(noon, lat, lon), precision: day ? 'day' : month ? 'month' : 'year', local: true };
  }
  if (FLOATING.test(value)) return { ms: instantAtPlace(Date.parse(value.replace(' ', 'T') + 'Z'), lat, lon), local: true };
  return { ms: Date.parse(value) };
}

/** A written time as an ISO instant, for code that reads times with `Date`. A
 * bare date at the edge of a range reaches the whole of what it names. */
export function writtenInstant(value: string, at?: { lat?: number; lon?: number }, edge?: 'start' | 'end'): string {
  const partial = edge ? PARTIAL.exec(value) : null;
  let ms: number;
  if (partial) {
    const [, y, m, d] = partial;
    const year = Number(y), month = m ? Number(m) - 1 : 0, day = d ? Number(d) : 1;
    const wall = edge === 'start' ? utc(year, month, day)
      : utc(m ? year : year + 1, m ? (d ? month : month + 1) : 0, d ? day + 1 : 1) - 1;
    ms = instantAtPlace(wall, at?.lat, at?.lon);
  } else ms = storyInstant(value, at?.lat, at?.lon).ms;
  return Number.isFinite(ms) ? new Date(Math.min(ms, LAST_READABLE)).toISOString() : value;
}
