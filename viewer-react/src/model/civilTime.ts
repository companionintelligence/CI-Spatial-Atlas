import lookup from '@photostructure/tz-lookup';
import { dayOnlyName } from '@companion-atlas/story';

// Look up the photo's zone on-device. No coordinates are sent to a time service.
const clocks = new Map<string, Intl.DateTimeFormat>();
function clock(zone: string) {
  let formatter = clocks.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone, month: '2-digit', day: '2-digit', year: 'numeric', era: 'short',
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

/** `Date` ends a day later. Up to here, every zone still has a day. */
const LAST = 8.64e15 - 86_400_000;
export const inCalendar = (ms: number) => Math.min(LAST, Math.max(-LAST, ms));

/** What a clock on the wall says. `wall` has its calendar fields as if they were UTC. */
export function wallClock(wall: number) {
  const at = new Date(inCalendar(wall));
  const [day, time] = at.toISOString().split('T');
  const hour = at.getUTCHours();
  return {
    stamp: day + 'T' + time!.slice(0, 5),
    whenDate: dayOnlyName({ ms: at.getTime(), unit: 'day' }),
    whenTime: (hour % 12 || 12) + time!.slice(2, 5) + (hour < 12 ? ' AM' : ' PM'),
  };
}

export function civilTime(ms: number, zone: string) {
  const instant = inCalendar(ms);
  const parts: Record<string, string> = {};
  for (const part of clock(zone).formatToParts(instant)) parts[part.type] = part.value;
  const field = (name: string) => Number(parts[name]);
  // `Date.UTC` takes the year 79 for 1979, and as text a year needs four digits, or six.
  const wall = new Date(0);
  wall.setUTCFullYear(parts.era === 'BC' ? 1 - field('year') : field('year'), field('month') - 1, field('day'));
  wall.setUTCHours(field('hour'), field('minute'), field('second'));
  const label = parts.timeZoneName || zone;
  return {
    ...wallClock(wall.getTime()),
    offset: wall.getTime() - Math.floor(instant / 1000) * 1000,
    // Before there were time zones, every place went by its own sun. The label would be GMT-4:56:02.
    zoneLabel: /:\d\d:\d\d$/.test(label) ? 'solar' : label,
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

/** For what somebody types. An hour that the clocks skip or repeat goes by the offset of the day before, as `Date` has it. */
export const typedInstant = (wall: number, zone: string) =>
  cameraInstant(wall, zone) ?? wall - civilTime(wall - 86_400_000, zone).offset;
