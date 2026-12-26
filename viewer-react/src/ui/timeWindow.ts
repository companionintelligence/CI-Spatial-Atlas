const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** A zoom level measures elapsed time, including during a clock change. A replay
 * of a calendar day instead follows the dates in the picker. */
const scales = [
  { ms: 0, short: 'All', label: 'All dates' },
  { ms: 365 * DAY, short: '1 yr', label: 'Year · 365 days' },
  { ms: 30 * DAY, short: '30d', label: 'Month · 30 days' },
  { ms: 7 * DAY, short: '7d', label: 'Week · 7 days' },
  { ms: DAY, short: '24h', label: 'Day · 24 hours' },
  { ms: HOUR, short: '1h', label: 'Hour · 60 minutes' },
  { ms: 10 * MINUTE, short: '10m', label: '10 minutes' },
  { ms: MINUTE, short: '1m', label: '1 minute' },
];

export function availableScales(span: number, daysOnly: boolean) {
  return scales.filter(({ ms }) => !ms || (ms < span && (!daysOnly || ms >= DAY)));
}

export function timeWindow(start: number, stop: number, anchor: number, span: number) {
  if (!Number.isFinite(anchor) || span <= 0 || span >= stop - start) return { start, stop };
  const left = Math.max(start, Math.min(stop - span, anchor - span / 2));
  return { start: left, stop: left + span };
}

/** Never treat a partially dated item as an anniversary on January 1. */
export function anniversaries(days: readonly string[], date: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return [];
  return days.filter(d => d.length === 10 && d.slice(4) === date.slice(4));
}
