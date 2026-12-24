import { useEffect, useRef, useState } from 'react';
import { findNearbyPlaces, useNearbyPlaces } from '../memory/nearbyPlaces.js';
import type { SamplePlaceContext } from '../story/samplePlaces.js';
import { FetchButton } from './FetchButton.js';

function NearbyLookup({ lat, lon }: { lat: number; lon: number }) {
  const entries = useNearbyPlaces(lat, lon);
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<'ready' | 'busy' | 'error' | 'empty'>('ready');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const load = async () => {
    request.current?.abort();
    const control = new AbortController();
    request.current = control;
    setState('busy');
    const timeout = window.setTimeout(() => control.abort(), 12_000);
    try {
      const results = await findNearbyPlaces(lat, lon, control.signal);
      if (!control.signal.aborted) setState(results.length ? 'ready' : 'empty');
    } catch {
      if (control === request.current) setState('error');
    } finally {
      window.clearTimeout(timeout);
    }
  };
  return <div className="nearby-context">
    {entries ? <>
        <h4>Nearby on Wikipedia</h4>
        <p className="info-fine">Nearby places may differ from where you stopped.</p>
        {(expanded ? entries : entries.slice(0, 1)).map(item => <article key={item.url}>
          <a href={item.url} target="_blank" rel="noopener noreferrer">{item.title} ↗</a>
          <span> · {item.distanceM < 50 ? 'within 50 m' : item.distanceM >= 1000 ? 'about ' + (item.distanceM / 1000).toFixed(1) + ' km' : 'about ' + Math.round(item.distanceM / 10) * 10 + ' m'}</span>
          {item.excerpt && <p>{item.excerpt}</p>}
        </article>)}
        {entries.length > 1 && <button type="button" className="info-text-action" aria-expanded={expanded}
          onClick={() => setExpanded(open => !open)}>
          {expanded ? 'Show fewer places' : 'Show ' + (entries.length - 1) + ' more nearby'}
        </button>}
        <p className="info-fine">Excerpts by Wikipedia contributors · <a href="https://creativecommons.org/licenses/by-sa/4.0/"
          target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a></p>
    </> : state === 'empty' ? <p role="status">No nearby articles with location data within 10 km.</p> : <>
      <FetchButton busy={state === 'busy'} className="info-text-action" onPress={() => void load()}>
        {state === 'busy' ? 'Looking nearby…' : state === 'error' ? 'Retry nearby search' : 'Find nearby places on Wikipedia'}
      </FetchButton>
      <p className="info-fine" role="status">{state === 'error' ? 'Wikipedia is unavailable right now.' :
        'Shares this location with Wikipedia, rounded to about one kilometer.'}</p>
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
  return <section className="visit-context" tabIndex={-1} aria-label="About this place">
    {context ? <>
      <h3>{context.scope === 'city' ? 'About ' : ''}{context.title}</h3>
      <p>{context.description}</p>
      <a className="info-source" href={context.url} rel="noopener noreferrer" target="_blank">{context.source} ↗</a>
    </> : description && <><h3>{placeName || 'About this place'}</h3><p>{description}</p></>}
    {lookup && context?.scope !== 'landmark' && <NearbyLookup key={lat + ':' + lon} lat={lat} lon={lon} />}
  </section>;
}
