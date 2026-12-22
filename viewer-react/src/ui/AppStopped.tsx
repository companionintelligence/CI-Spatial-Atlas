import { Component, type ErrorInfo, type ReactNode } from 'react';

/** What people see when Atlas or its map cannot go on. */
export function AppStopped({ what = 'Atlas' }: { what?: string }) {
  return (
    <div className="atlas-boot" role="alert">
      <div className="msg">
        <strong>{what} stopped.</strong>
        <span>Reload Atlas to carry on.</span>
        <button className="atlas-btn primary" type="button" onClick={() => window.location.reload()}>Reload Atlas</button>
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
