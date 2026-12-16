import { clampToSpan } from './skyTime.js';

export interface HistoricalTime {
  instantMs: number;
  filtered: boolean;
}

export interface TimeSpan {
  startMs: number;
  stopMs: number;
}

/** Choosing a place also chooses its moment; the sky and weather use this instant. */
export function timeForMemory(memoryTimeMs: number, span: TimeSpan): HistoricalTime {
  return { instantMs: clampToSpan(memoryTimeMs, span.startMs, span.stopMs), filtered: true };
}

/** Return to the full archive and its initial sky. */
export function resetHistoricalTime(span: TimeSpan): HistoricalTime {
  return { instantMs: span.startMs, filtered: false };
}

export function timeCountLabel(filtered: boolean, visible: number, total: number, days: number): string {
  return filtered
    ? `${visible} ${visible === 1 ? 'memory' : 'memories'} within ±${days} days`
    : `All ${total} ${total === 1 ? 'memory' : 'memories'} visible`;
}
