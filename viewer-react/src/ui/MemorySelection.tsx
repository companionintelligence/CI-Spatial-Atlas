import { useMemo, useState, type FormEvent } from 'react';
import { hasMemorySelection, memoryScopeFromSearch } from '../memory/scope.js';
import { historyConnectHref } from './memoryConnectHref.js';
import { ClockIcon } from './icons.js';

const dayLabel = new Intl.DateTimeFormat('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** A calendar date is labelled in its own calendar. A precise instant keeps its UTC suffix. */
function describe(search: string) {
  const params = new URLSearchParams(search);
  if (!hasMemorySelection(search)) return null;
  const { maxItems, bbox } = memoryScopeFromSearch(search);
  const start = params.get('memoryStart');
  const end = params.get('memoryEnd');
  const zone = params.get('memoryZone') ?? 'UTC';
  const when = (date: string) => date.includes('T') ? date.replace('T', ' ') : dayLabel.format(new Date(date));
  const title = start && end ? start === end ? when(start) : when(start) + ' – ' + when(end)
    : start ? 'From ' + when(start) : end ? 'Through ' + when(end) : 'Selected memories';
  const calendar = (start?.length === 10 || end?.length === 10) ? zone.replaceAll('_', ' ') : null;
  const detail = [calendar, maxItems ? 'Up to ' + maxItems.toLocaleString() + (maxItems === 1 ? ' memory' : ' memories') : null,
    bbox ? 'In the selected area' : null].filter(Boolean).join(' · ');
  return { title, detail, zone, date: (start ?? end)?.slice(0, 10) ?? '' };
}

/** Keep the exact server, bounds and limit. A day is an explicit change to both dates.
 * No code, bearer or old map position is copied into the new link. */
function selectionUrl(href: string) {
  const current = new URL(href);
  const next = new URL(historyConnectHref(href));
  const memory = current.searchParams.get('memory');
  if (memory !== null) next.searchParams.set('memory', memory);
  return next;
}

export function memoryDayHref(href: string, date: string, zone: string) {
  const next = selectionUrl(href);
  next.searchParams.set('memoryStart', date);
  next.searchParams.set('memoryEnd', date);
  next.searchParams.set('memoryZone', zone);
  memoryScopeFromSearch(next.search);
  return next.href;
}

/** Only an explicit choice can remove a date filter. Keep area and count restrictions. */
export function allDatesHref(href: string) {
  const next = selectionUrl(href);
  for (const key of ['memoryStart', 'memoryEnd', 'memoryZone']) next.searchParams.delete(key);
  return next.href;
}

function DayPicker({ date, zone, connected }: { date: string; zone?: string; connected: boolean }) {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const zones = useMemo(() => Array.from(new Set([device, 'UTC', ...(zone ? [zone] : []),
    ...(Intl.supportedValuesOf?.('timeZone') ?? [])])), [device, zone]);
  const [day, setDay] = useState(date);
  const [timeZone, setTimeZone] = useState(zone ?? device);
  const [error, setError] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      window.location.assign(memoryDayHref(window.location.href, day, timeZone));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Choose a different day or time zone.');
    }
  };
  return (
    <form className="mc-flow" onSubmit={submit}>
      <label>Day<input type="date" required value={day} max="9999-12-31" onChange={e => setDay(e.target.value)}/></label>
      <label>Time zone
        <select value={timeZone} onChange={e => setTimeZone(e.target.value)}>
          {zones.map(name => <option key={name} value={name}>
            {name.replaceAll('_', ' ')}{name === device ? ' (this device)' : ''}
          </option>)}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="mc-secondary">Use this day</button>
      {date && connected && <a href={allDatesHref(window.location.href)}>Show all dates</a>}
    </form>
  );
}

/** Always show what will be requested, including before renewing access. */
export function MemorySelection({ connected = false }: { connected?: boolean }) {
  const [editing, setEditing] = useState(false);
  let selection;
  try {
    selection = describe(window.location.search);
  } catch {
    // Never describe malformed links as unfiltered or offer a broader retry.
    return <p role="alert">The Memory filters in this link are invalid. Check the original link.</p>;
  }
  if (!selection && !connected) return null;
  return (
    <section className="mc-selection" aria-label="Memory selection">
      {selection && <div>
        <strong>{selection.title}</strong>
        {selection.detail && <p className="mc-muted">{selection.detail}</p>}
      </div>}
      <details onToggle={event => setEditing(event.currentTarget.open)}>
        <summary><ClockIcon aria-hidden="true"/>{selection?.date ? 'Change day or time zone' : 'Choose a day'}</summary>
        {editing && <DayPicker connected={connected} date={selection?.date ?? ''} zone={selection?.date ? selection.zone : undefined}/>}
      </details>
    </section>
  );
}

/** A Memory whose only memories with a place are Google Timeline visits, which the globe keeps apart. */
export interface OnlyTimelineVisits {
  count: number;
  shown: boolean;
  show: () => void;
}

export function NoLocatedMemories({ change, visits }: { change: () => void; visits?: OnlyTimelineVisits | null }) {
  const selection = describe(window.location.search);
  const here = selection ? ' for this selection' : '';
  const only = visits && visits.count > 0 && <>
    <p>{visits.count === 1
      ? `Your only memory with a location${here} is a Timeline visit.`
      : `Your only memories with a location${here} are ${visits.count.toLocaleString()} Timeline visits.`}
    {visits.shown && ' They are the blue rings on the globe.'}</p>
    {!visits.shown && <button className="start-journey" onClick={visits.show}>Show Timeline visits</button>}
  </>;
  if (!selection) return only || <p>No memories with a location yet.</p>;
  return <>
    {only || <p>No memories with a location for this selection.</p>}
    <button className="browse-moments" onClick={change}>{selection.title} · Choose a day</button>
  </>;
}
