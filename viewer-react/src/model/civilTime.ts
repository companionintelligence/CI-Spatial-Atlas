import lookup from '@photostructure/tz-lookup';

// Look up the photo's zone on-device. No coordinates are sent to a time service.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string) {
  let formatter = clocks.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, month: '2-digit', day: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      timeZoneName: 'short',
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

export function civilTime(ms: number, zone: string) {
  const parts: Record<string, string> = {};
  for (const part of clock(zone).formatToParts(ms)) parts[part.type] = part.value;
  const { year, month, day, hour, minute, second } = parts;
  const stamp = year + '-' + month + '-' + day + 'T' + hour + ':' + minute;
  const offset = Date.parse(stamp + ':' + second + 'Z') - Math.floor(ms / 1000) * 1000;
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  return {
    stamp, offset, zoneLabel: parts.timeZoneName || zone,
    whenDate: months[Number(month) - 1] + ' ' + Number(day) + ', ' + year,
    whenTime: (Number(hour) % 12 || 12) + ':' + minute + (Number(hour) < 12 ? ' AM' : ' PM'),
  };
}

// The input is a camera's calendar fields encoded as UTC. Check both sides
// of a clock change. Never silently roll through a gap or pick one of two
// instants in a repeated hour. Preserve seconds and fractional milliseconds.
export function cameraInstant(wall: number, zone: string) {
  if (!Number.isFinite(wall)) return null;
  const day = 86_400_000;
  const offsets = new Set([-day, 0, day].map(delta => civilTime(wall + delta, zone).offset));
  const matches = [...offsets].filter(offset => civilTime(wall - offset, zone).offset === offset);
  return matches.length === 1 ? wall - matches[0]! : null;
}

/** A story's clock at this point, as calendar fields encoded as UTC: the civil
 * zone there, else local solar time, which is UTC without a longitude. */
export function wallAtPlace(ms: number, lat?: number, lon?: number) {
  if (!Number.isFinite(ms)) return NaN;
  const zone = photoZone(lat, lon);
  return ms + (zone ? civilTime(ms, zone).offset : ((lon ?? 0) / 15) * 3_600_000);
}

/** The instant at which a story's clock at this point reads `wall` (calendar
 * fields encoded as UTC): the civil zone there, else local solar time, which is
 * UTC without a longitude. A time that a clock change skips moves past the gap
 * and a repeated one takes its first occurrence, so neither is lost. */
export function instantAtPlace(wall: number, lat?: number, lon?: number) {
  if (!Number.isFinite(wall)) return NaN;
  const zone = photoZone(lat, lon);
  if (!zone) return wall - ((lon ?? 0) / 15) * 3_600_000;
  return cameraInstant(wall, zone) ?? wall - civilTime(wall - 86_400_000, zone).offset;
}

export type TimePrecision = 'day' | 'month' | 'year';

const PARTIAL = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;
const FLOATING = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;

/** A stored time as the story means it at a place. `Date.parse` reads a bare
 * date as UTC midnight, which is the previous day west of Greenwich, and a time
 * without an offset as the reader's own zone. Here a bare date is noon on that
 * day at the place, and an offset-less time is the clock there. */
export function storyInstant(value: string | undefined, lat?: number, lon?: number): { ms: number; precision?: TimePrecision } {
  if (!value) return { ms: NaN };
  const partial = PARTIAL.exec(value);
  if (partial) {
    const [, year, month, day] = partial;
    const wall = Date.parse(`${year}-${month ?? '01'}-${day ?? '01'}T12:00:00Z`);
    return { ms: instantAtPlace(wall, lat, lon), precision: day ? 'day' : month ? 'month' : 'year' };
  }
  if (FLOATING.test(value)) return { ms: instantAtPlace(Date.parse(value + 'Z'), lat, lon) };
  return { ms: Date.parse(value) };
}
