import { useState } from 'react';

import { disconnectMemory } from '../story/disconnectMemory.js';
import { MemoryDialog } from './ConnectMemorySheet.js';
import { DeleteMemoryAccount } from './DeleteMemoryAccount.js';
import { memoryHost } from './memoryConnectHref.js';

/** The Memory Atlas is connected to: what it may do there, and how to end the connection. */
export function MemoryConnection({ url, historyScope = false, onClose }: {
  url: string; historyScope?: boolean; onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const disconnect = () => void disconnectMemory().catch((err: Error) => setError(err.message));

  return (
    <MemoryDialog title="Companion Memory" onClose={onClose}>
      {deleting ? (
        <DeleteMemoryAccount memoryUrl={url} onClose={() => setDeleting(false)} onDeleted={disconnect} />
      ) : (
        <div className="mc-flow">
          <p>Connected to <b>{memoryHost(url)}</b>.</p>
          <p className="mc-muted">{historyScope
            ? 'Atlas can read your photos and places here. It can’t change your Memory.'
            : 'Atlas can read your memories here and save to them.'}</p>
          {error && <p role="alert">{error}</p>}
          <button className="mc-primary" type="button" onClick={() => window.location.reload()}>Refresh memories</button>
          <button className="mc-secondary" type="button" onClick={disconnect}>Disconnect</button>
          {historyScope ? (
            <a className="mc-alternative" href="https://hub.ci.computer/user-settings" target="_blank" rel="noopener noreferrer">
              Manage or delete your Companion account
            </a>
          ) : (
            <button className="mc-alternative" type="button" onClick={() => setDeleting(true)}>Delete my account</button>
          )}
        </div>
      )}
    </MemoryDialog>
  );
}
