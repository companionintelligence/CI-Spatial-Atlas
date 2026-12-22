import { photoZone } from '../model/civilTime.js';
import { useEffect } from 'react';
import { FlagIcon, ClockIcon, PlaneIcon } from './icons.js';
import type { Place } from '@companion-atlas/story';
import { isFilePlace, kindOfPlace } from '../story/filePlaces.js';
import './PlaceCard.css';

const KIND_LABEL: Record<string, string> = {
  room: 'Room', building: 'Building', venue: 'Venue', address: 'Address',
  neighborhood: 'Neighborhood', city: 'City', region: 'Region', country: 'Country',
  continent: 'Continent', planet: 'Planet', other: 'Place',
};

function formatVisit(iso?: string, timeZone = 'UTC'): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { timeZone, year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Detail card for a named CI-Server Place, and for what a file holds besides
 * memories — deliberately lighter than `MemoryInspector`: no hero image, no
 * scrapbook actions (a Place is the *context* memories happen in, not itself a
 * collectible memory). Docks in the same slot as `MemoryInspector`, shown
 * instead of it while a place is focused (see `AtlasApp`).
 */
export function PlaceCard({ place, onFly, onClose }: {
  place: Place;
  onFly: (p: Place) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const coord = place.latitude != null && place.longitude != null
    ? `${Math.abs(place.latitude).toFixed(2)}°${place.latitude >= 0 ? 'N' : 'S'} ${Math.abs(place.longitude).toFixed(2)}°${place.longitude >= 0 ? 'E' : 'W'}`
    : 'No position';
  const lastVisit = formatVisit(place.visitStats.lastVisitAt, photoZone(place.latitude ?? undefined, place.longitude ?? undefined));
  const visits = place.visitStats.visitCount;
  const kind = isFilePlace(place) ? kindOfPlace(place) : KIND_LABEL[place.placeKind ?? 'other'] ?? 'Place';

  return (
    <aside className="atlas-inspector place-card" aria-label="Place detail" tabIndex={-1}>
      <div className="atlas-insp-body">
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
          <div className="atlas-insp-title">{place.name ?? 'Unnamed place'}</div>
          <button className="atlas-icon-btn" title="Close" aria-label="Close" onClick={onClose}>✕</button>
        </div>
        {place.description && (
          <p style={{ margin: 0, fontSize: 12.5, lineHeight: 1.5, whiteSpace: 'pre-line', overflowWrap: 'anywhere', color: 'var(--atlas-fg-dim)' }}>{place.description}</p>
        )}
        <div className="atlas-meta-row"><FlagIcon />{kind} <span className="m">{coord}</span></div>
        {(visits > 0 || lastVisit) && <div className="atlas-meta-row">
          <ClockIcon />
          {visits > 0 ? <>{visits} visit{visits === 1 ? '' : 's'}{lastVisit && <span className="m">last {lastVisit}</span>}</> : lastVisit}
        </div>}
        <div className="atlas-insp-actions">
          <button className="atlas-btn primary" onClick={() => onFly(place)} disabled={place.latitude == null}>
            <PlaneIcon />Fly here
          </button>
        </div>
      </div>
    </aside>
  );
}
