import { useEffect, useRef, useState } from 'react';

import { disconnectMemory, openWithoutMemory, type StillListed } from '../story/disconnectMemory.js';
import { MemoryDialog } from './MemoryDialog.js';

/** The button that ends a connection. */
export function DisconnectMemory() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [left, setLeft] = useState<StillListed | null>(null);
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => { onScreen.current = false; };
  }, []);

  const disconnect = async () => {
    setBusy(true);
    setError('');
    try {
      const still = await disconnectMemory();
      // Whoever closed the sheet meanwhile still sees the memories that this ended.
      if (!still || !onScreen.current) return openWithoutMemory();
      setLeft(still);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Atlas could not disconnect. Try again.');
    }
    setBusy(false);
  };

  return (
    <>
      {error && <p role="alert">{error}</p>}
      <button className="mc-secondary" type="button" disabled={busy} onClick={() => void disconnect()}>
        {busy ? 'Disconnecting…' : 'Disconnect'}
      </button>
      {left && <StillListedDialog title="Disconnected here" left={left} onDone={openWithoutMemory}/>}
    </>
  );
}

/**
 * What the person can do about a sign-in that Atlas has forgotten and could not end. It is gone from
 * the page behind this dialog too, so every way to close it has to load Atlas again.
 */
export function StillListedDialog({ title, left: { kind, href }, replaced = false, onDone }: {
  title: string; left: StillListed;
  /** A new connection has taken its place. */
  replaced?: boolean;
  onDone: () => void;
}) {
  const your = replaced ? 'your earlier' : 'your';
  return (
    <MemoryDialog title={title} onClose={onDone}>
      <div className="mc-flow">
        <p>{kind === 'approval'
          ? `Atlas has forgotten ${your} approval, but could not tell Companion. To end it everywhere, open Devices in your Companion account settings and remove Atlas.`
          : `Atlas has forgotten ${your} sign-in, but could not tell ${replaced ? 'that' : 'your'} Memory. To end it everywhere, open the API keys in ${replaced ? 'its' : 'your Memory'} settings and remove Companion Atlas.`}</p>
        {href && <a className="mc-primary" href={href} target="_blank" rel="noopener noreferrer">
          {kind === 'approval' ? 'Open Devices' : 'Open Memory settings'} <span aria-hidden="true">↗</span>
        </a>}
        <button className="mc-secondary" type="button" onClick={onDone}>Done</button>
      </div>
    </MemoryDialog>
  );
}
