import { EARTH_RADIUS_METRES, haversineMetres, validLatLon, type LatLon } from '../location/logic.js';
import type { AtlasMemory } from '../model/atlasModel.js';

export interface TravelLeg {
  from: AtlasMemory;
  to: AtlasMemory;
  /** Earliest possible departure after known dwell, and the next observation. */
  startMs: number;
  endMs: number;
  distanceKm: number;
  /** Lower bound based on direct distance and the full available interval. */
  minimumKmh: number | null;
  mode: 'walk' | 'bike' | 'motor' | 'flight' | 'unknown' | 'gap' | 'stay' | 'invalid';
}

const HOUR = 3_600_000;
const DEG = Math.PI / 180;

/** Playback heuristics only. Stops and detours can raise the actual moving
 * speed considerably. Leave the ambiguous bands open, and never pick a
 * particular vehicle (a highway and a railway can produce the same pace). */
function estimateMode(km: number, hours: number, kmh: number): TravelLeg['mode'] {
  if (km < 0.1) return 'stay'; // Allow for GPS noise and the size of a venue.
  if (kmh > 1200) return 'invalid'; // Often a story clock or a bad timestamp.
  if (hours > 12 || kmh < 1 || (hours > 3 && km < 15)) return 'gap';
  if (hours < 1 / 60 || km < 0.2) return 'unknown'; // Little evidence for a mode.
  if (kmh >= 2 && kmh <= 6.5 && km <= 10) return 'walk';
  if (kmh >= 10 && kmh <= 24 && km <= 40) return 'bike';
  if (kmh >= 30 && kmh <= 180 && km >= 2) return 'motor';
  if (kmh >= 350 && km >= 250) return 'flight';
  return 'unknown';
}

/** Work only between consecutive observations. A dated stop with no
 * coordinates interrupts the chain. Undated records have no place in it. */
export function travelLegs(memories: readonly AtlasMemory[]): TravelLeg[] {
  const ordered = memories.filter(m => Number.isFinite(m.timeMs) && !m.undated).sort((a, b) => a.timeMs - b.timeMs);
  const legs: TravelLeg[] = [];
  for (let i = 1; i < ordered.length; i++) {
    const from = ordered[i - 1]!;
    const to = ordered[i]!;
    const origin = validLatLon(from.lat, from.lon);
    const destination = validLatLon(to.lat, to.lon);
    if (!origin || !destination) continue;
    const distanceKm = haversineMetres(origin, destination) / 1000;
    const dwellMs = (from.durationMinutes ?? 0) * 60_000;
    const startMs = from.timeMs + dwellMs;
    const endMs = to.timeMs;
    const hours = (endMs - startMs) / HOUR;
    // A date alone says nothing about the hour, so nothing about pace.
    if (from.dateText || to.dateText || from.timeEstimated || to.timeEstimated || dwellMs < 0 || !Number.isFinite(hours) || hours <= 0) {
      // Keep the original interval so the UI can explain conflicting times.
      legs.push({ from, to, startMs: from.timeMs, endMs, distanceKm, minimumKmh: null, mode: 'invalid' });
      continue;
    }
    const minimumKmh = distanceKm / hours;
    const mode = estimateMode(distanceKm, hours, minimumKmh);
    legs.push({ from, to, startMs, endMs, distanceKm, minimumKmh, mode });
  }
  return legs;
}

/** Find the half-open interval [departure, arrival) during playback or scrubbing.
 * Zero-duration transitions and time spent at a stop have no active leg. */
export function activeLeg(legs: readonly TravelLeg[], timeMs: number): TravelLeg | undefined {
  if (!Number.isFinite(timeMs)) return undefined;
  let lo = 0, hi = legs.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (legs[mid]!.endMs <= timeMs) lo = mid + 1;
    else hi = mid;
  }
  const leg = legs[lo];
  return leg && leg.startMs <= timeMs ? leg : undefined;
}

/** A constant-speed position along the short great-circle arc. This is a
 * playback estimate. No street route or intermediate GPS fix is implied. */
export function travelPoint(leg: TravelLeg, timeMs: number): LatLon | undefined {
  const { from, to, startMs, endMs, mode } = leg;
  if (mode === 'invalid' || mode === 'gap' || mode === 'stay' ||
      !Number.isFinite(timeMs) || timeMs < startMs || timeMs > endMs || endMs <= startMs) return;
  const a = validLatLon(from.lat, from.lon);
  const b = validLatLon(to.lat, to.lon);
  if (!a || !b) return;
  if (timeMs === startMs) return a;
  if (timeMs === endMs) return b;

  // Interpolating the unit vectors avoids jumping across Greenwich on
  // journeys that cross ±180°. An antipodal pair has no unique arc.
  const angle = leg.distanceKm * 1000 / EARTH_RADIUS_METRES;
  if (!(angle > 0 && angle < Math.PI - 1e-8)) return;
  const t = (timeMs - startMs) / (endMs - startMs);
  const left = Math.sin((1 - t) * angle);
  const right = Math.sin(t * angle);
  const ax = left * Math.cos(a.lat * DEG);
  const bx = right * Math.cos(b.lat * DEG);
  const x = ax * Math.cos(a.lon * DEG) + bx * Math.cos(b.lon * DEG);
  const y = ax * Math.sin(a.lon * DEG) + bx * Math.sin(b.lon * DEG);
  const z = left * Math.sin(a.lat * DEG) + right * Math.sin(b.lat * DEG);
  return { lat: Math.atan2(z, Math.hypot(x, y)) / DEG, lon: Math.atan2(y, x) / DEG };
}
