import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

import { CloudIcon } from './icons.js';
import './MemoryConnection.css';

/** Native top layer keeps the globe and XR preview inert and handles focus
 * restoration and keyboard traversal even as the available actions change. */
export function MemoryDialog({ title, onClose, children, busy = false, icon = <CloudIcon aria-hidden="true"/>, closeLabel = 'Close' }: {
  title: string; onClose: () => void; children: ReactNode; busy?: boolean; icon?: ReactNode; closeLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // A layout effect, because it ends while the dialog is still in the page. The browser gives the
  // focus back only then.
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog className="mc-dialog" ref={dialog} aria-labelledby={titleId}
      onCancel={event => {
        // React also passes on the cancel of a dialog that opened from this one, and of a file field.
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
      <div className="mc-body">
        <header>
          <h2 id={titleId}>{icon}{title}</h2>
          <button type="button" className="mc-close" aria-label={closeLabel} disabled={busy} onClick={onClose}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
              <path d="m6 6 12 12M18 6 6 18"/>
            </svg>
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
