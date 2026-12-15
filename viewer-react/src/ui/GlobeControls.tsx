/** Touch targets for the flat globe. They sit over the map only on phones;
 * gestures continue to work on the rest of the canvas. */
export function GlobeControls({ onZoomIn, onZoomOut, onTilt, onRecenter, disabled, tiltDisabled }: {
  onZoomIn: () => void;
  onZoomOut: () => void;
  onTilt: () => void;
  onRecenter: () => void;
  disabled?: boolean;
  tiltDisabled?: boolean;
}) {
  return (
    <div className="atlas-globe-controls" role="group" aria-label="Globe navigation">
      <button type="button" aria-label="Zoom in" title="Zoom in" disabled={disabled} onClick={onZoomIn}>+</button>
      <button type="button" aria-label="Zoom out" title="Zoom out" disabled={disabled} onClick={onZoomOut}>−</button>
      <button type="button" aria-label="Tilt globe" title="Toggle overhead and angled view" disabled={disabled || tiltDisabled} onClick={onTilt}>Tilt</button>
      <button type="button" aria-label="Fit all data" title="Recenter and fit all data" disabled={disabled} onClick={onRecenter}>Fit</button>
    </div>
  );
}
