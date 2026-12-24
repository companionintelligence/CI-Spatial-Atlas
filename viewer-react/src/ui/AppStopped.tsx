import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { filesMayBeWhy, filesOpened } from '../story/openingFiles.js';

export function reloadAtlas(): void {
  filesOpened(); // The mark has done its work, and the next page tries again.
  window.location.reload();
}

/** What people see when Atlas or its map cannot go on. */
export function AppStopped({ what = 'Atlas', noGraphics = false, withLayers = false, goOn }: {
  what?: string;
  /** The map did not even start. */
  noGraphics?: boolean;
  /** The map shows layers, which can stop it again at every start. */
  withLayers?: boolean;
  /** Everything but the map still works, and what stops the map can only be removed there. */
  goOn?: () => void;
}) {
  const [offerWithout] = useState(() => !noGraphics && filesMayBeWhy());
  const openWithout = async () => {
    await import('../story/myMap.js').then(({ leaveFilesOut }) => leaveFilesOut()).catch(() => {});
    reloadAtlas();
  };
  return (
    <div className="atlas-boot" role="alert">
      <div className="msg">
        <strong>{noGraphics ? 'The map can’t start here.' : `${what} stopped.`}</strong>
        <span>{noGraphics
          ? 'It needs WebGL graphics. In a browser, turn on graphics acceleration in the settings, or open Atlas in another browser.'
          : `Reload Atlas to carry on.${offerWithout ? ' If it stops again, open it without the files you added. Nothing is deleted.'
            : withLayers ? ' If it stops again, carry on without the map and turn off its layers.' : ''}`}</span>
        <button className="atlas-btn primary" type="button" onClick={reloadAtlas}>Reload Atlas</button>
        {offerWithout && <button className="atlas-btn" type="button" onClick={() => void openWithout()}>Open without my files</button>}
        {goOn && <button className="atlas-btn" type="button" onClick={goOn}>Carry on without the map</button>}
      </div>
    </div>
  );
}

/** Shows `AppStopped` in place of a blank page when a part of the screen throws while it draws. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[atlas] the screen could not be drawn', error, info.componentStack);
  }

  override render() {
    return this.state.failed ? <AppStopped/> : this.props.children;
  }
}
