import { Component, useState, type ErrorInfo, type ReactNode } from 'react';
import { filesMayBeWhy, filesOpened } from '../story/openingFiles.js';

/** What people see when Atlas or its map cannot go on. */
export function AppStopped({ what = 'Atlas' }: { what?: string }) {
  const [offerWithout] = useState(filesMayBeWhy);
  const reload = () => {
    filesOpened(); // The mark has done its work, and the next page tries again.
    window.location.reload();
  };
  const openWithout = async () => {
    await import('../story/myMap.js').then(({ leaveFilesOut }) => leaveFilesOut()).catch(() => {});
    reload();
  };
  return (
    <div className="atlas-boot" role="alert">
      <div className="msg">
        <strong>{what} stopped.</strong>
        <span>Reload Atlas to carry on.{offerWithout && ' If it stops again, open it without the files you added. Nothing is deleted.'}</span>
        <button className="atlas-btn primary" type="button" onClick={reload}>Reload Atlas</button>
        {offerWithout && <button className="atlas-btn" type="button" onClick={() => void openWithout()}>Open without my files</button>}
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
