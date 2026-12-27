import { useState } from 'react';

import { AccountLinks, DeleteMemoryAccount } from './DeleteMemoryAccount.js';
import { DisconnectMemory } from './DisconnectMemory.js';
import { MemorySelection } from './MemorySelection.js';
import { MemoryDialog } from './MemoryDialog.js';
import { memoryHost } from './memoryConnectHref.js';
import { OpenRoomVisits } from './OpenRoomVisits.js';

/** The Memory Atlas is connected to: what it may do there, and how to end the connection. */
export function MemoryConnection({ url, historyScope = false, onClose }: {
  url: string; historyScope?: boolean; onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);

  return (
    <MemoryDialog title="Companion Memory" onClose={onClose}>
      {deleting ? (
        <DeleteMemoryAccount memoryUrl={url} onClose={() => setDeleting(false)}/>
      ) : (
        <div className="mc-flow">
          <p>Connected to <b>{memoryHost(url)}</b>.</p>
          <p className="mc-muted">{historyScope
            ? 'Atlas can read your photos and places here. It can’t change your Memory.'
            : 'Atlas can read your memories here and save to them.'}</p>
          <MemorySelection connected/>
          <OpenRoomVisits/>
          <button className="mc-primary" type="button" onClick={() => window.location.reload()}>Refresh memories</button>
          <DisconnectMemory/>
          {historyScope ? <AccountLinks memoryUrl={url}/>
            : <button className="mc-alternative" type="button" onClick={() => setDeleting(true)}>Delete my account</button>}
        </div>
      )}
    </MemoryDialog>
  );
}
