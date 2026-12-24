import { civilTime, cameraInstant, wallClock } from './civilTime.js';
import type { AtlasMemory } from './atlasModel.js';

type Reference = number | string;
export const clockStamp = (ms: number, shift: Reference) =>
  typeof shift === 'string' ? civilTime(ms, shift).stamp : wallClock(ms + shift).stamp;

/** The same moment as the rest of Atlas writes it: "Mar 1, 2026" and "7:40 AM". */
export const clockFace = (ms: number, shift: Reference) =>
  typeof shift === 'string' ? civilTime(ms, shift) : wallClock(ms + shift);

/** The displayed solar clock uses longitude, independent of the browser zone.
 * Keep that reference fixed while the picker is open, even across a flight. */
export const solarShift = (lon?: number) => Math.round((lon ?? 0) * 240_000);

export function clockTarget(stamp: string, shift: Reference, start: number, end: number): number | null {
  const wall = Date.parse(stamp + 'Z');
  const ms = typeof shift === 'string' ? cameraInstant(wall, shift) : wall - shift;
  if (ms === null) return null;
  // As text, the year +012024 would come before 2024.
  const wallAt = (at: number) => Date.parse(clockStamp(at, shift) + 'Z');
  if (!Number.isFinite(ms) || clockStamp(ms, shift) !== stamp || wall < wallAt(start) || wall > wallAt(end)) return null;
  return Math.min(end, Math.max(start, ms));
}

/** The day that a moment is listed under. Of a day without an hour, the clock of a place far away can show the day before or after. */
export const dayOf = (stop: AtlasMemory, shift: Reference) =>
  stop.timeEstimated && /^\d{4}-\d\d-\d\d$/.test(stop.day ?? '') ? stop.day! : clockStamp(stop.timeMs, shift).split('T')[0]!;

export function daysWithMemories(stops: AtlasMemory[], shift: Reference) {
  const days = new Map<string, AtlasMemory[]>();
  for (const stop of stops) {
    if (!Number.isFinite(stop.timeMs)) continue;
    const label = dayOf(stop, shift);
    const group = days.get(label);
    if (group) group.push(stop);
    else days.set(label, [stop]);
  }
  return new Map([...days].sort(([a], [b]) => Date.parse(a) - Date.parse(b)));
}
