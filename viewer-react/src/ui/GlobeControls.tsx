import { Compass, Layers, LocateFixed, Maximize, Minimize, Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Viewer } from 'cesium';
import { cameraViewTarget } from '../renderers/rooftop.js';
import { streetViewPanoramaUrl } from '../memory/streetview.js';
import { StreetViewDialog, type StreetPlace } from './StreetViewDialog.js';
import { BuildingIcon, CameraIcon } from './icons.js';
import './GlobeControls.css';

type Target = StreetPlace & { id?: string };
export interface MapExplore {
  viewer?: Viewer | null;
  memory?: Target | null;
  place?: { latitude?: number | null; longitude?: number | null; name?: string | null } | null;
  search?: { lat: number; lon: number; label: string } | null;
  onPause: () => void;
  onRooftop?: (point: Target) => void;
  busy: boolean;
  model3D: boolean;
  offline: boolean;
  /** Gets the buttons, which float over the globe on a phone. */
  panel?: (buttons: HTMLElement | null) => void;
}

/** Prefer the explicit selection. Resolve a free camera only on a click,
 * before pausing its flight. Never submit an unplaced memory to Maps. */
export function exploreTarget({ search, place, memory, viewer }: Pick<MapExplore, 'search' | 'place' | 'memory' | 'viewer'>): Target | null {
  if (search) return { title: search.label, lat: search.lat, lon: search.lon };
  if (place?.latitude != null && place.longitude != null) {
    return { title: place.name || 'Selected place', lat: place.latitude, lon: place.longitude };
  }
  if (memory?.lat != null && memory.lon != null) return memory;
  const point = viewer && cameraViewTarget(viewer);
  return point ? { ...point, title: 'Map center' } : null;
}

function ExploreViews({ options, disabled }: { options: MapExplore; disabled?: boolean }) {
  const { onRooftop, model3D, busy, offline } = options;
  const [street, setStreet] = useState<{ memory: StreetPlace; panorama: string } | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!message) return;
    const timeout = window.setTimeout(() => setMessage(''), 4200);
    return () => window.clearTimeout(timeout);
  }, [message]);
  const open = (action: 'roof' | 'street') => {
    if (action === 'roof' && !onRooftop) return setMessage('Switch to the 3D globe to fly closer.');
    if (action === 'street' && offline) return setMessage('Choose an online map for Street View.');
    const target = exploreTarget(options);
    const panorama = streetViewPanoramaUrl(target?.lat, target?.lon);
    if (!target || !panorama) return setMessage('Center the map on a place or select a memory.');
    setMessage('');
    if (action === 'roof') onRooftop?.(target);
    else {
      options.onPause();
      setStreet({ memory: target, panorama });
    }
  };
  const subject = options.search?.label || options.place?.name || options.memory?.place || options.memory?.title || 'map center';
  return <>
    <div ref={options.panel} className="globe-views" role="group" aria-label="Explore this place">
      <button type="button" aria-label={`Street View at ${subject}`} aria-haspopup="dialog"
        disabled={disabled} title={`Look around ${subject} in Google Street View`} onClick={() => open('street')}>
        <CameraIcon /><span>Street <span className="globe-view-long">View</span></span>
      </button>
      <button type="button" aria-label={`${model3D ? 'Rooftop view' : 'Aerial close-up'} at ${subject}`}
        aria-busy={busy} disabled={disabled || busy} onClick={() => open('roof')}
        title={model3D ? `Load 3D buildings and fly to ${subject}` : `Fly closer to ${subject}`}>
        <BuildingIcon /><span>{busy ? 'Flying…' : model3D ? 'Rooftop' : 'Aerial'}</span>
      </button>
      {message && <div className="globe-views-hint" role="status">{message}</div>}
    </div>
    {street && <StreetViewDialog {...street} dismiss={() => setStreet(null)} />}
  </>;
}

/** The same small navigation cluster stays in reach on desktop and phone.
 * The compass keeps the current target and scale when it points north.
 * Embeds have no Explore rail, so they retain a fit action here. */
export function GlobeControls({ onZoomIn, onZoomOut, onTilt, onNorth, onFit, onQuiet, quiet, disabled, tiltDisabled, tilted, explore }: {
  explore?: MapExplore;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onTilt: () => void;
  onNorth: () => void;
  onFit?: () => void;
  onQuiet?: () => void;
  quiet?: boolean;
  disabled?: boolean;
  tiltDisabled?: boolean;
  tilted?: boolean;
}) {
  return (
    <div className="atlas-globe-controls" role="group" aria-label="Map navigation">
      {explore && !quiet && <ExploreViews options={explore} disabled={disabled} />}
      {!tiltDisabled && <>
        <button type="button" className="globe-control-north" aria-label="Point north" title="Point north (N)" aria-keyshortcuts="N" disabled={disabled} onClick={onNorth}>
          <Compass aria-hidden="true" />
        </button>
        <button type="button" className="globe-control-tilt" aria-label={tilted ? 'Return to overhead view' : 'Tilt the map'} title={tilted ? 'Return to overhead view' : 'Tilt the map'} aria-pressed={Boolean(tilted)} disabled={disabled} onClick={onTilt}>
          <Layers aria-hidden="true" />
          <span>{tilted ? 'Overhead' : 'Tilt'}</span>
        </button>
      </>}
      <button type="button" className="globe-control-zoom" aria-label="Zoom out" title="Zoom out" disabled={disabled} onClick={onZoomOut}><Minus aria-hidden="true"/></button>
      <button type="button" className="globe-control-zoom" aria-label="Zoom in" title="Zoom in" disabled={disabled} onClick={onZoomIn}><Plus aria-hidden="true"/></button>
      {onFit && <button type="button" className="globe-control-fit" aria-label="Fit all places" title="Fit all places" disabled={disabled} onClick={onFit}><LocateFixed aria-hidden="true"/><span>Fit all</span></button>}
      {onQuiet && <button type="button" className="globe-control-clean" onClick={onQuiet} aria-pressed={quiet} aria-label={quiet ? 'Show controls' : 'Hide controls'} title={quiet ? 'Show controls' : 'Hide controls'}>
        {quiet ? <Minimize aria-hidden="true"/> : <Maximize aria-hidden="true"/>}
      </button>}
    </div>
  );
}
