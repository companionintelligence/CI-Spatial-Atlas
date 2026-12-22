import { civilTime, cameraInstant } from './civilTime.js';
import type { AtlasMemory } from './atlasModel.js';

type Reference = number | string;
export const clockStamp = (ms: number, shift: Reference) => typeof shift === 'string'
  ? civilTime(ms, shift).stamp : new Date(ms + shift).toISOString().slice(0, 16);

/** The same moment as the rest of Atlas writes it: "Mar 1, 2026" and "7:40 AM". */
export const clockFace = (ms: number, shift: Reference) =>
  typeof shift === 'string' ? civilTime(ms, shift) : civilTime(ms + shift, 'UTC');

/** The displayed solar clock uses longitude, independent of the browser zone.
 * Keep that reference fixed while the picker is open, even across a flight. */
export const solarShift = (lon?: number) => Math.round((lon ?? 0) * 240_000);

export function clockTarget(stamp: string, shift: Reference, start: number, end: number): number | null {
  const wall = Date.parse(stamp + 'Z');
  const ms = typeof shift === 'string' ? cameraInstant(wall, shift) : wall - shift;
  if (ms === null) return null;
  if (!Number.isFinite(ms) || clockStamp(ms, shift) !== stamp ||
      stamp < clockStamp(start, shift) || stamp > clockStamp(end, shift)) return null;
  return Math.min(end, Math.max(start, ms));
}

export function daysWithMemories(stops: AtlasMemory[], shift: Reference) {
  const days = new Map<string, AtlasMemory[]>();
  for (const stop of stops) {
    if (!Number.isFinite(stop.timeMs)) continue;
    const label = clockStamp(stop.timeMs, shift).slice(0, 10);
    const group = days.get(label);
    if (group) group.push(stop);
    else days.set(label, [stop]);
  }
  return days;
}
