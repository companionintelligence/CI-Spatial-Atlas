import { useState } from 'react';
import type { MemorySpan, MemoryTrip } from '@companion-atlas/story';
import type { PartialMemory } from '../memory/client.js';
import { daysSpan } from '../memory/scope.js';
import { photoZone } from '../model/civilTime.js';
import type { Trips } from '../scrapbook/useJourneys.js';

/** What came of a trip or some days that somebody picked. */
export interface Started {
  /** Stops that were not in the scrapbook yet. */
  added: number;
  /** All stops of the span. */
  stops: number;
  partial?: PartialMemory;
  /** The selection of the link left part of the span out. */
  clipped?: boolean;
  /** All of it. */
  outside?: boolean;
}

type Status = { s: 'idle' } | { s: 'busy' } | { s: 'done'; text: string } | { s: 'error'; text: string };

const DAY_FORMAT = { month: 'short', day: 'numeric', year: 'numeric' } as const;

/** The time zone of this device. */
const deviceZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

/** A day as the list names it, in a time zone: "Jun 1, 2026". */
function dayParts(ms: number, timeZone: string): { month: string; day: string; year: string } {
  const parts: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-US', { ...DAY_FORMAT, timeZone }).formatToParts(ms)) parts[part.type] = part.value;
  return { month: parts.month ?? '', day: parts.day ?? '', year: parts.year ?? '' };
}

/**
 * The days of a trip at its place, or in `zone` for one without a place: "Jun 1–9, 2026", "May 30–Jun 2, 2026" or
 * "Dec 30, 2025–Jan 2, 2026".
 */
export function tripDays(trip: Pick<MemoryTrip, 'start' | 'end' | 'location'>, zone: string): string {
  const timeZone = photoZone(trip.location?.lat, trip.location?.lon) ?? zone;
  const [a, b] = [trip.start, trip.end].map((time) => dayParts(Date.parse(time), timeZone)) as [ReturnType<typeof dayParts>, ReturnType<typeof dayParts>];
  if (a.year !== b.year) return `${a.month} ${a.day}, ${a.year}–${b.month} ${b.day}, ${b.year}`;
  if (a.month !== b.month) return `${a.month} ${a.day}–${b.month} ${b.day}, ${b.year}`;
  return a.day === b.day ? `${a.month} ${a.day}, ${a.year}` : `${a.month} ${a.day}–${b.day}, ${a.year}`;
}

/** The title that a trip gives a scrapbook: its own name, or its place and days. */
export function tripTitle(trip: Pick<MemoryTrip, 'title' | 'unnamed' | 'start' | 'end' | 'location'>, zone: string): string {
  return trip.unnamed ? `${trip.title}, ${tripDays(trip, zone)}` : trip.title;
}

/** What the scrapbook says once the stops are in. */
export function startedText({ added, stops, partial, clipped, outside }: Started): string {
  if (outside) return 'That time is outside the selection that this link opened, so Atlas read nothing.';
  const count = (n: number) => `${n} stop${n === 1 ? '' : 's'}`;
  const what = !stops ? 'Memory has nothing with a place and a date in that time.'
    : added === stops ? `Added ${count(added)}.`
    : !added ? `All ${count(stops)} were in the scrapbook already.`
    : `Added ${count(added)}. The other ${stops - added} were in the scrapbook already.`;
  const cut = clipped ? ' Only the days inside the selection that this link opened are in it.' : '';
  return partial
    ? `${what}${cut} Memory has ${partial.total.toLocaleString('en-US')} memories with a place in that time. Atlas read the newest ${partial.shown.toLocaleString('en-US')}. Pick fewer days for the earlier ones.`
    : what + cut;
}

/**
 * Makes a journey in one step from a connected Memory: from a trip that Google Timeline recognized, or from a range of
 * days. Every visit and photo with a place in it becomes a stop in the scrapbook, where it can be edited, curated,
 * played and saved like any other.
 *
 * @param zone The time zone that the days of a range are in. This device's unless a test says otherwise.
 */
export function JourneyStarter({ trips, open, zone = deviceZone(), onStart }: {
  trips: Trips | null;
  /** Open at first: the scrapbook is empty. */
  open: boolean;
  zone?: string;
  onStart: (span: MemorySpan, title?: string) => Promise<Started>;
}) {
  const [tripId, setTripId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [status, setStatus] = useState<Status>({ s: 'idle' });
  // Only at first: once stops are in, it stays open with what it says of them.
  const [shown, setShown] = useState(open);
  const list = trips?.state === 'ready' ? trips.trips : [];
  const trip = list.find(({ id }) => id === tripId);
  const busy = status.s === 'busy';

  const run = async (span: () => MemorySpan, title?: string) => {
    setStatus({ s: 'busy' });
    try {
      setStatus({ s: 'done', text: startedText(await onStart(span(), title)) });
    } catch (error) {
      setStatus({ s: 'error', text: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <details className="sb-travel sb-start" open={shown} onToggle={(event) => setShown(event.currentTarget.open)}>
      <summary>Start from a trip or dates</summary>
      <p>Every visit and photo with a place in it becomes a stop, in time order.</p>
      <div className="sb-start-row">
        <select
          aria-label="Trip from Google Timeline"
          value={tripId}
          disabled={!list.length || busy}
          onChange={(event) => setTripId(event.target.value)}
        >
          <option value="">
            {trips?.state === 'loading' ? 'Looking for trips…' : list.length ? 'Choose a trip' : 'No trips'}
          </option>
          {list.map((one) => <option key={one.id} value={one.id}>{`${tripDays(one, zone)} · ${one.title}`}</option>)}
        </select>
        <button
          type="button"
          className="sb-browse"
          disabled={!trip || busy}
          onClick={() => trip && void run(() => ({ start: trip.start, end: trip.end }), tripTitle(trip, zone))}
        >
          Add trip
        </button>
      </div>
      {trips?.state === 'ready' && !list.length && (
        <p className="sb-status dim">Memory has no trips from Google Timeline. A range of days works without them.</p>
      )}
      {trips?.state === 'error' && <p className="sb-status err">{`The trips could not be read. ${trips.message}`}</p>}
      <div className="sb-start-row sb-start-days">
        <label>From <input type="date" value={from} max={to || undefined} disabled={busy} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>to <input type="date" value={to} min={from || undefined} disabled={busy} onChange={(event) => setTo(event.target.value)} /></label>
        <button
          type="button"
          className="sb-browse"
          disabled={!from || !to || busy}
          onClick={() => void run(() => daysSpan(from, to, zone))}
        >
          Add days
        </button>
      </div>
      <p className={`sb-status${status.s === 'error' ? ' err' : ' dim'}`} role="status">
        {status.s === 'busy' ? 'Reading Companion Memory…' : status.s === 'done' || status.s === 'error' ? status.text : ''}
      </p>
    </details>
  );
}
