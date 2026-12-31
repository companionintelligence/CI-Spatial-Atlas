import { useEffect, useRef, useState, type ReactNode } from 'react';

import { UNNAMED } from '../auth/tokenAccount.js';
import { accountOf } from '../memory/account.js';
import type { MemorySource } from '../memory/client.js';
import { isInstalledApp } from '../native/bridge.js';
import { disconnectMemory, openWithoutMemory, type StillListed } from '../story/disconnectMemory.js';
import { connections, deleteWork, forgetAnswers, inWords, workFor, type Work } from '../story/ownWork.js';
import { MemoryDialog } from './MemoryDialog.js';

/**
 * The button that leaves `memories`. What somebody made for them stays here unless they say otherwise, so it asks
 * first when there is anything: others may use this device too.
 */
export function LeaveMemory({ memories, busy = false, onLeave, children }: {
  memories: () => MemorySource[]; busy?: boolean; onLeave: () => void; children: ReactNode;
}) {
  const [work, setWork] = useState<Work | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');

  const leave = () => {
    setWork(null);
    forgetAnswers(memories());
    onLeave();
  };
  const press = () => {
    const here = workFor(memories());
    if (!here) return leave();
    setError('');
    setWork(here);
  };
  const remove = async () => {
    setDeleting(true);
    setError('');
    try {
      await deleteWork(memories());
      leave();
    } catch {
      setError('Atlas could not delete all of it. Try again.');
    }
    setDeleting(false);
  };

  return (
    <>
      <button className="mc-secondary" type="button" disabled={busy} onClick={press}>{children}</button>
      {work && <MemoryDialog title="Keep your work here?" busy={deleting} onClose={() => setWork(null)}>
        <div className="mc-flow">
          <p>{isInstalledApp() ? 'This device' : 'This browser'} has {inWords(work)} that you made for this Memory.</p>
          <p>{memories().some((memory) => accountOf(memory) === UNNAMED)
            ? 'This connection has no account. If you keep your work, everyone who connects here the same way sees it.'
            : 'If you keep it, Atlas shows it when you connect the same way with the same account again. Other accounts don’t see it in Atlas.'}</p>
          {error && <p role="alert">{error}</p>}
          <button className="mc-primary" type="button" disabled={deleting} onClick={leave}>Keep it and disconnect</button>
          <button className="mc-secondary mc-danger" type="button" disabled={deleting} onClick={() => void remove()}>
            {deleting ? 'Deleting…' : 'Delete it and disconnect'}
          </button>
          <p className="mc-muted">What you saved to a Companion Memory stays there.</p>
        </div>
      </MemoryDialog>}
    </>
  );
}

/** The button that ends a connection. `url` names the Memory on a page that may have no sign-in for it. */
export function DisconnectMemory({ url }: { url?: string }) {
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
      <LeaveMemory memories={() => connections(url)} busy={busy} onLeave={() => void disconnect()}>
        {busy ? 'Disconnecting…' : 'Disconnect'}
      </LeaveMemory>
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
