import { useEffect, useRef, useState } from 'react';
import { findNearbyPlaces, type NearbyPlace } from '../memory/nearbyPlaces.js';
import type { SamplePlaceContext } from '../story/samplePlaces.js';

function NearbyLookup({ lat, lon }: { lat: number; lon: number }) {
  const [state, setState] = useState<'ready' | 'busy' | 'error' | NearbyPlace[]>('ready');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const load = async () => {
    request.current?.abort();
    const control = new AbortController();
    request.current = control;
    setState('busy');
    const timeout = window.setTimeout(() => control.abort(), 12_000);
    try {
      const entries = await findNearbyPlaces(lat, lon, control.signal);
      if (!control.signal.aborted) setState(entries);
    } catch {
      if (control === request.current) setState('error');
    } finally {
      window.clearTimeout(timeout);
    }
  };
  return <div className="nearby-context">
    {Array.isArray(state) ? <>
      {!state.length ? <p role="status">No nearby articles with location data.</p> : <>
        <h4>Nearby on Wikipedia</h4>
        <p className="info-fine">Nearby places may differ from where you stopped.</p>
        {state.map(item => <article key={item.url}>
          <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title} ↗</a>
          <span> · {item.distanceM < 50 ? 'within 50 m' : 'about ' + Math.round(item.distanceM / 10) * 10 + ' m'}</span>
          <p>{item.excerpt}</p>
        </article>)}
        <p className="info-fine">Excerpts by Wikipedia contributors · <a href="https://creativecommons.org/licenses/by-sa/4.0/"
          target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a></p>
      </>}
    </> : <>
      <button type="button" className="info-text-action" disabled={state === 'busy'} onClick={load}>
        {state === 'busy' ? 'Looking nearby…' : state === 'error' ? 'Retry nearby search' : 'Find nearby places on Wikipedia'}
      </button>
      <p className="info-fine" role="status">{state === 'error' ? 'Wikipedia is unavailable right now.' :
        'Shares this location rounded to three decimal places with Wikipedia.'}</p>
    </>}
  </div>;
}

export function PlaceContext({ context, description, lat, lon, offline, placeName }: {
  context?: SamplePlaceContext;
  description?: string;
  lat?: number;
  lon?: number;
  offline?: boolean;
  placeName?: string;
}) {
  const lookup = !offline && lat != null && lon != null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  if (!context && !description && !lookup) return null;
  return <section className="visit-context" aria-label="About this place">
    {context ? <>
      <h3>{context.scope === 'city' ? 'About ' : ''}{context.title}</h3>
      <p>{context.description}</p>
      <a className="info-source" href={context.url} rel="noopener noreferrer" target="_blank">{context.source} ↗</a>
    </> : description && <><h3>{placeName || 'About this place'}</h3><p>{description}</p></>}
    {lookup && context?.scope !== 'landmark' && <NearbyLookup key={lat + ':' + lon} lat={lat} lon={lon} />}
  </section>;
}
