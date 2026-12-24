import type { CzmlOptions } from '@companion-atlas/story';
import { writtenInstant } from './civilTime.js';

/** Have the globe read story times, and keep its clock, as the stop list does.
 * Left to itself it reads dates in UTC and offset-less times in the reader's zone,
 * which hides things from the moment the list shows them. */
export function czmlOptions(startMs: number, stopMs: number): CzmlOptions {
  const known = Number.isFinite(startMs) && Number.isFinite(stopMs);
  return {
    instant: writtenInstant,
    ...(known ? { clock: { start: new Date(startMs).toISOString(), stop: new Date(stopMs).toISOString() } } : {}),
  };
}
