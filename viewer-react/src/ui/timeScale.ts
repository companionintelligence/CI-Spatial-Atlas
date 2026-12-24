import { dayOnlyName } from '@companion-atlas/story';
import { civilTime, inCalendar } from '../model/civilTime.js';
import { byTime, storyFraction, storyTimeAt } from '../model/storyClock.js';
import type { AtlasMemory } from '../model/atlasModel.js';

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const YEAR = 365 * DAY;

export type Stop = Pick<AtlasMemory, 'timeMs' | 'id' | 'title' | 'place' | 'timeEstimated' | 'undated' | 'day'>;

/** Chronological, including simultaneous memories. Some imported stories have
 * a narrower explicit playback range than their complete list of memories. */
export function timeStops<T extends Stop>(memories: readonly T[], start: number, stop: number): T[] {
  return memories.filter(m => m.timeMs >= start && m.timeMs <= stop).sort(byTime);
}

export function stepTime(key: string, ms: number, start: number, stop: number): number | null {
  const span = stop - start;
  const small = Math.max(1, Math.round(span / 100));
  const big = Math.max(1, Math.round(span / 10));
  switch (key) {
    case 'ArrowLeft': case 'ArrowDown': return Math.max(start, ms - small);
    case 'ArrowRight': case 'ArrowUp': return Math.min(stop, ms + small);
    case 'PageDown': return Math.max(start, ms - big);
    case 'PageUp': return Math.min(stop, ms + big);
    case 'Home': return start;
    case 'End': return stop;
    default: return null;
  }
}

/** Seek to exact timestamps near the dots. Use binary search so even a very
 * large archive can follow the pointer without walking every event per frame. */
export function nearestStop(stops: readonly Stop[], ms: number): number {
  if (!stops.length) return -1;
  let left = 0;
  let right = stops.length - 1;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (stops[mid].timeMs < ms) left = mid + 1;
    else right = mid;
  }
  return left > 0 && ms - stops[left - 1].timeMs <= stops[left].timeMs - ms ? left - 1 : left;
}

export function seekAt(
  stops: readonly Stop[], start: number, stop: number, x: number, width: number, radius: number, beats?: readonly number[],
) {
  const span = stop - start;
  if (span <= 0 || width <= 0) return { ms: start, index: -1 };
  const ratio = Math.min(1, Math.max(0, x / width));
  const ms = beats ? Math.round(storyTimeAt(beats, ratio)) : start + Math.round(span * ratio);
  const index = nearestStop(stops, ms);
  const target = stops[index];
  // Always allow a trip to the endpoints, even beside a crowded memory.
  if (target && (ms === target.timeMs ||
      (ratio > 0 && ratio < 1 && (beats
        ? Math.abs(ratio - storyFraction(beats, target.timeMs)) * width <= radius
        : Math.abs(ms - target.timeMs) <= radius * span / width)))) {
    return { ms: target.timeMs, index };
  }
  return { ms, index: -1 };
}

/** Collapse neighboring dots at phone widths. Keep each visible dot on an
 * actual event, preserving the exact tie between a tap and its timestamp. */
export function groupStops(stops: readonly Stop[], start: number, stop: number, width: number, beats?: readonly number[]) {
  const groups: { fraction: number; count: number }[] = [];
  for (const memory of stops) {
    const fraction = beats ? storyFraction(beats, memory.timeMs) : (memory.timeMs - start) / Math.max(1, stop - start);
    const previous = groups[groups.length - 1];
    if (previous && (fraction - previous.fraction) * width < 12) previous.count++;
    else groups.push({ fraction, count: 1 });
  }
  return groups;
}

const utc = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options });
  return (ms: number) => format.format(ms);
};
const yearOnly = (ms: number) => dayOnlyName({ ms, unit: 'year' });
const yearMonth = (ms: number) => dayOnlyName({ ms, unit: 'month' });
const monthDay = utc({ month: 'short', day: 'numeric' });
const hourMinute = utc({ hour: 'numeric', minute: '2-digit' });
const seconds = utc({ hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** Sparse stories get labels at actual stops. A dense archive gets a regular
 * scale. Anchor both ends and keep empty space around the endpoint labels. */
export function rulerLabels(
  stops: readonly Stop[], start: number, stop: number, width: number, beats?: readonly number[], zone?: string, recorded = false,
) {
  const span = stop - start;
  if (span <= 0 || !Number.isFinite(span)) return [];
  // Many map files know the days and no hours. A recorded track always has hours.
  const daysOnly = span > 5 * DAY || (!recorded && stops.length > 0 && stops.every(m => m.timeEstimated));
  const format = span > 100 * YEAR ? yearOnly : span > 400 * DAY ? yearMonth
    : daysOnly ? monthDay : span < 5 * MINUTE ? seconds : hourMinute;
  // A day without an hour stands at one that is the same day in UTC.
  const isDay = (ms: number) => stops.some(m => m.timeMs === ms && m.timeEstimated && m.day);
  const wall = (ms: number) => inCalendar(ms) + (zone && !isDay(ms) ? civilTime(ms, zone).offset : 0);
  const dateWithTime = !daysOnly && Math.floor(wall(start) / DAY) !== Math.floor(wall(stop) / DAY);
  const size = dateWithTime ? 136 : format === seconds ? 108 : 84;
  const label = (ms: number) => !daysOnly && isDay(ms) ? monthDay(wall(ms))
    : (dateWithTime ? monthDay(wall(ms)) + ' · ' : '') + format(wall(ms));
  const intervals = Math.max(1, Math.min(8, Math.floor(width / size) - 1));
  const candidates = stops.length && stops.length <= intervals + 1
    ? stops.map(m => m.timeMs)
    : Array.from({ length: intervals - 1 }, (_, i) => beats ? storyTimeAt(beats, (i + 1) / intervals) : start + span * (i + 1) / intervals);
  const first = label(start);
  const last = label(stop);
  const bothEnds = width >= size * 1.55 && last !== first;
  // Beside two labels the name of the time zone needs more room. The date next to the ruler has it too.
  const zoneName = (format === hourMinute || format === seconds) && !isDay(start) && !(bothEnds && width < size * 2.05)
    ? ' ' + (zone ? civilTime(start, zone).zoneLabel : 'UTC') : '';
  const marks = [{ fraction: 0, label: first + zoneName }];
  if (!bothEnds) return marks;
  for (const ms of candidates) {
    const fraction = beats ? storyFraction(beats, ms) : (ms - start) / span;
    const prev = marks[marks.length - 1];
    if ((fraction - prev.fraction) * width < (prev.fraction ? size : size * 1.5) ||
        (1 - fraction) * width < size * 1.5) continue;
    const text = label(ms);
    if (text !== first && text !== prev.label && text !== last) marks.push({ fraction, label: text });
  }
  marks.push({ fraction: 1, label: last });
  return marks;
}
