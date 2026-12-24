/** In the order of time. What has no date stands at the end of the clock, and so it comes last, as in the story package. */
export const byTime = (a: { timeMs: number; undated?: boolean }, b: { timeMs: number; undated?: boolean }): number =>
  Number(!!a.undated) - Number(!!b.undated) || a.timeMs - b.timeMs;

/** Whether something has exactly this date. */
export const happensAt = (memories: readonly { timeMs: number; undated?: boolean }[], ms: number): boolean =>
  memories.some((m) => !m.undated && m.timeMs === ms);

/** The moment to show: inside the story's own clock, except for the date of a place that the clock leaves out. */
export const momentIn = (
  memories: readonly { timeMs: number; undated?: boolean }[], { startMs, stopMs }: { startMs: number; stopMs: number }, ms: number,
): number => (happensAt(memories, ms) ? ms : Math.min(stopMs, Math.max(startMs, ms)));

/** A scrapbook advances one interval per beat. The time inside each interval
 * stays in real milliseconds for lighting, weather, estimates and handoffs.
 * This keeps a short walk playable even beside a gap of several months. */
export function storyStops(times: readonly number[]): number[] {
  return [...new Set(times.filter(Number.isFinite))].sort((a, b) => a - b);
}

export function storyPlaybackDuration(stopCount: number): number {
  return Math.max(1, stopCount - 1) * 6000;
}

/** Sorted unique stops, as returned by storyStops. */
export function storyFraction(stops: readonly number[], ms: number): number {
  if (stops.length < 2 || ms <= stops[0] || !Number.isFinite(ms)) return 0;
  const last = stops.length - 1;
  if (ms >= stops[last]) return 1;
  let lo = 0, hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (stops[mid] <= ms) lo = mid;
    else hi = mid;
  }
  return (lo + (ms - stops[lo]) / (stops[hi] - stops[lo])) / last;
}

export function storyTimeAt(stops: readonly number[], fraction: number): number {
  if (stops.length < 2 || fraction <= 0 || !Number.isFinite(fraction)) return stops[0] ?? 0;
  const last = stops.length - 1;
  if (fraction >= 1) return stops[last];
  const cursor = fraction * last;
  const i = Math.floor(cursor);
  return stops[i] + (cursor - i) * (stops[i + 1] - stops[i]);
}

export function advanceStoryTime(stops: readonly number[], currentMs: number, fraction: number): number {
  return stops.length ? storyTimeAt(stops, storyFraction(stops, currentMs) + fraction) : currentMs;
}
