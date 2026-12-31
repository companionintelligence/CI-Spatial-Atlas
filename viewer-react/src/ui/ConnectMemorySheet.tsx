import { useState, type FormEvent, type ReactNode } from 'react';

import { historyConnectHref, memoryAddressFromInput, memoryConnectHref, memoryHost } from './memoryConnectHref.js';
import { ConnectToMemory } from './ConnectToMemory.js';
import { DeleteMemoryAccount } from './DeleteMemoryAccount.js';
import { DisconnectMemory, LeaveMemory } from './DisconnectMemory.js';
import { HistoryGrantConnect } from './HistoryGrantConnect.js';
import { MemorySelection } from './MemorySelection.js';
import { MemoryDialog } from './MemoryDialog.js';
import { withoutCredentials } from '../embed/embedMode.js';
import { clearMemoryTokenForUrl, nativeMemoryUrl, storedMemoryApiKey, storedMemoryToken } from '../memory/auth.js';
import { companionApprovalAvailable } from '../memory/available.js';
import { forgetMemoryUrl, memoryAddress, pendingMemoryUrl, rememberedMemoryUrl } from '../story/rememberedMemory.js';
import { clearLocalHandoff } from '../story/localHandoff.js';
import { isNativeShell } from '../native/bridge.js';
import { OpenRoomVisits } from './OpenRoomVisits.js';

type View = 'signed in' | 'approval' | 'direct' | 'deleting';

export function ConnectMemorySheet({ onClose, connectedUrl, changing = false, landing }: {
  onClose: () => void;
  connectedUrl?: string;
  /** Opened to replace the connection, so a saved sign-in is not offered again. */
  changing?: boolean;
  /** A first visit to a dated link has no underlying map to dismiss to. */
  landing?: ReactNode;
}) {
  const saved = rememberedMemoryUrl();
  const current = memoryAddress(new URL(window.location.href).searchParams.get('memory'));
  const [address, setAddress] = useState(() => current ?? memoryAddress(connectedUrl) ?? saved ?? '');
  const [error, setError] = useState('');
  // A configured Memory takes precedence on startup. Don't offer an approval
  // that would silently reload the previously configured server.
  const configured = Boolean((import.meta as unknown as { env: Record<string, string> }).env.VITE_MEMORY_URL);
  const directOnly = configured || !companionApprovalAvailable();
  /** A phone's saved sign-in. The sheet can open over the sample, which hides that connection. */
  const signedInTo = connectedUrl || changing ? undefined : nativeMemoryUrl();
  const [view, setView] = useState<View>(signedInTo ? 'signed in' : directOnly || connectedUrl ? 'direct' : 'approval');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = memoryAddressFromInput(window.location.href, address);
    const next = normalized && memoryConnectHref(window.location.href, normalized);
    if (!normalized || !next) {
      setError('Enter the address of your Memory, starting with https:// and without a password or token in it.');
      return;
    }
    pendingMemoryUrl(normalized);
    void clearLocalHandoff();
    window.location.assign(next);
  };

  const target = current ?? saved;
  const forget = () => {
    if (saved && target === saved && !forgetMemoryUrl()) {
      setError('This browser did not let Atlas forget the address. Check the storage settings for this site.');
      return;
    }
    pendingMemoryUrl(null);
    if (target) clearMemoryTokenForUrl(target);
    void clearLocalHandoff();
    const next = new URL(window.location.href);
    for (const key of ['memory', 'token', 'apiKey', 'xrReturn']) next.searchParams.delete(key);
    next.hash = withoutCredentials(next.hash);
    window.location.replace(next.href);
  };

  const body = (
    <>
      {view !== 'deleting' && <MemorySelection/>}
      {!landing && view !== 'deleting' && <OpenRoomVisits/>}
      {view === 'signed in' && signedInTo && <div className="mc-flow">
        <p>This device is signed in to <b>{memoryHost(signedInTo)}</b>.</p>
        <a className="mc-primary" href={historyConnectHref(window.location.href)}>Open my memories</a>
        <DisconnectMemory/>
        <button className="mc-alternative" type="button" onClick={() => setView(directOnly ? 'direct' : 'approval')}>
          Connect to another Memory
        </button>
      </div>}
      {view === 'deleting' && connectedUrl &&
        <DeleteMemoryAccount memoryUrl={connectedUrl} onClose={() => setView('direct')}/>}
      {view === 'approval' && <HistoryGrantConnect onClose={landing ? undefined : onClose} focused={!!landing}/>}
      {view === 'direct' && (isNativeShell() ? <ConnectToMemory/> : (
        <form className="mc-flow" onSubmit={submit}>
          {connectedUrl ? <p>Connected to <b>{memoryHost(connectedUrl)}</b>.</p> : !configured && directOnly && <p>
            Connect a Companion Memory to see your photos, trips and places on the globe. Its owner has
            to <a href="https://ci.computer/support/companion-atlas#memory" target="_blank" rel="noopener noreferrer">let
            this copy of Atlas connect</a> first.
          </p>}
          <label htmlFor="mc-address">Memory address</label>
          <input id="mc-address" type="url" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false}
            placeholder="https://memory.example.com/memory" value={address} required aria-invalid={!!error}
            aria-describedby={error ? 'mc-address-error' : 'mc-address-hint'}
            onChange={event => { setAddress(event.target.value); setError(''); }}/>
          <p className="mc-muted" id="mc-address-hint">Paste the link from your Memory page. Sign in if prompted. Atlas remembers the address after it connects.</p>
          {error && <p id="mc-address-error" role="alert">{error}</p>}
          <button type="submit" className="mc-primary">Connect directly</button>
          {target && <LeaveMemory onLeave={forget}
            memories={() => [{ url: target, token: storedMemoryToken(target), apiKey: storedMemoryApiKey(target) }]}>
            {current ? 'Disconnect from this server' : 'Forget saved address'}
          </LeaveMemory>}
          {connectedUrl && <button className="mc-alternative" type="button" onClick={() => setView('deleting')}>Delete my account</button>}
        </form>
      ))}
      {!directOnly && (view === 'approval' || view === 'direct') && (
        <button type="button" className="mc-alternative" onClick={() => setView(view === 'direct' ? 'approval' : 'direct')}>
          {view === 'direct' ? 'Use Companion approval instead' : 'Use a Memory address instead'}
        </button>
      )}
    </>
  );
  if (landing) return (
    <main className="mc-recovery">
      <section className="mc-body">
        <h1>Connect your memories</h1>
        {body}
        {landing}
      </section>
    </main>
  );
  return <MemoryDialog title={signedInTo || connectedUrl ? 'Companion Memory' : 'Connect your memories'} onClose={onClose}>
    {body}
  </MemoryDialog>;
}
