/** Shown when Atlas could not open at all. Being offline is the one cause a page can tell. */
export function StartupError({ online = navigator.onLine }: { online?: boolean }) {
  return (
    <div className="atlas-boot" role="alert">
      <div className="msg">
        <strong>Atlas couldn’t start.</strong>
        <span>
          {online
            ? 'Something went wrong while it was opening. Reload Atlas to try again.'
            : 'You’re offline. Connect to the internet, then reload Atlas.'}
        </span>
        <button className="atlas-btn primary" type="button" onClick={() => window.location.reload()}>Reload Atlas</button>
      </div>
    </div>
  );
}
