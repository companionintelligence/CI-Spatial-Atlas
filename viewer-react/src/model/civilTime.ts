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
