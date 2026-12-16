import './GlobeControls.css';

/** The same small navigation cluster stays in reach on desktop and phone.
 * The compass keeps the current target and scale when it points north.
 * Embeds have no Explore rail, so they retain a fit action here. */
export function GlobeControls({ onZoomIn, onZoomOut, onTilt, onNorth, onFit, disabled, tiltDisabled, tilted }: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onTilt: () => void;
  onNorth: () => void;
  onFit?: () => void;
  disabled?: boolean;
  tiltDisabled?: boolean;
  tilted?: boolean;
}) {
  return (
    <div className="atlas-globe-controls" role="group" aria-label="Map navigation">
      {!tiltDisabled && <>
        <button type="button" className="globe-control-north" aria-label="Point north" title="Point north (N)" aria-keyshortcuts="N" disabled={disabled} onClick={onNorth}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" /><path d="m12 5 2.4 7L12 19l-2.4-7L12 5Z" /><path d="M12 5v7" />
          </svg>
        </button>
        <button type="button" className="globe-control-tilt" aria-label={tilted ? 'Return to overhead view' : 'Tilt the map'} title={tilted ? 'Return to overhead view' : 'Tilt the map'} aria-pressed={Boolean(tilted)} disabled={disabled} onClick={onTilt}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 16.5 12 12l9 4.5-9 4.5-9-4.5Z" /><path d="M5 12.5 12 9l7 3.5" /><path d="M8 7.5 12 5l4 2.5" />
          </svg>
        </button>
      </>}
      <button type="button" className="globe-control-zoom" aria-label="Zoom out" title="Zoom out" disabled={disabled} onClick={onZoomOut}>−</button>
      <button type="button" className="globe-control-zoom" aria-label="Zoom in" title="Zoom in" disabled={disabled} onClick={onZoomIn}>+</button>
      {onFit && <button type="button" className="globe-control-fit" aria-label="Fit all places" title="Fit all places" disabled={disabled} onClick={onFit}>Fit all</button>}
    </div>
  );
}
