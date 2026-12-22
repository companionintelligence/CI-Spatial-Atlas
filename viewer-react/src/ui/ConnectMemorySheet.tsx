import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { memoryAddressFromInput, memoryConnectHref, memoryHost } from './memoryConnectHref.js';
import { ConnectToMemory } from './ConnectToMemory.js';
import { HistoryGrantConnect } from './HistoryGrantConnect.js';
import { clearMemoryTokenForUrl, nativeMemoryUrl } from '../memory/auth.js';
import { forgetMemoryUrl, memoryAddress, pendingMemoryUrl, rememberedMemoryUrl } from '../story/rememberedMemory.js';
import { clearLocalHandoff } from '../story/localHandoff.js';
import { isNativeShell } from '../native/bridge.js';
import { CloudIcon } from './icons.js';

/** Native top layer keeps the globe and XR preview inert and handles focus
 * restoration and keyboard traversal even as the available actions change. */
export function MemoryDialog({ title, onClose, children, busy = false, icon = <CloudIcon aria-hidden="true"/>, closeLabel = 'Close connection' }: {
  title: string; onClose: () => void; children: ReactNode; busy?: boolean; icon?: ReactNode; closeLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  return (
    <dialog className="mc-dialog" ref={dialog} aria-labelledby="atlas-connect-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={event => { if (!busy && event.target === event.currentTarget) onClose(); }}>
      <div className="mc-body">
        <header>
          <h2 id="atlas-connect-title">{icon}{title}</h2>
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

export function ConnectMemorySheet({ onClose, connectedUrl }: { onClose: () => void; connectedUrl?: string }) {
  const saved = rememberedMemoryUrl();
  const current = memoryAddress(new URL(window.location.href).searchParams.get('memory'));
  const [address, setAddress] = useState(() => current ?? memoryAddress(connectedUrl) ?? saved ?? '');
  const [error, setError] = useState('');
  // A configured or native Memory takes precedence on startup. Don't offer
  // an approval that would silently reload the previously configured server.
  const directOnly = Boolean(nativeMemoryUrl() || (import.meta as unknown as { env: Record<string, string> }).env.VITE_MEMORY_URL);
  const [direct, setDirect] = useState(directOnly || !!connectedUrl);
  const goDirect = (enabled: boolean) => {
    setError('');
    setDirect(enabled);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalized = memoryAddressFromInput(window.location.href, address);
    const next = normalized && memoryConnectHref(window.location.href, normalized);
    if (!normalized || !next) {
      setError('Enter an HTTPS Memory page or API address without a password or token.');
      return;
    }
    pendingMemoryUrl(normalized);
    clearLocalHandoff();
    window.location.assign(next);
  };

  const forget = () => {
    const target = current ?? saved;
    if (saved && target === saved && !forgetMemoryUrl()) {
      setError('Check site storage settings to forget this address.');
      return;
    }
    pendingMemoryUrl(null);
    if (target) clearMemoryTokenForUrl(target);
    clearLocalHandoff();
    const next = new URL(window.location.href);
    for (const key of ['memory', 'token', 'apiKey', 'xrReturn']) next.searchParams.delete(key);
    window.location.replace(next.href);
  };

  return (
    <MemoryDialog title={direct && connectedUrl ? 'Companion Memory' : 'Connect your memories'} onClose={onClose}>
      {!direct ? <HistoryGrantConnect /> : isNativeShell() ? <ConnectToMemory /> : (
        <form className="mc-flow" onSubmit={submit}>
          {connectedUrl && <p>Connected to <b>{memoryHost(connectedUrl)}</b>.</p>}
          <label htmlFor="mc-address">Memory address</label>
          <input id="mc-address" type="url" inputMode="url" autoComplete="url" autoCapitalize="none" spellCheck={false}
            placeholder="https://memory.example.com/memory" value={address} required aria-invalid={!!error}
            aria-describedby={error ? 'mc-address-error' : 'mc-address-hint'}
            onChange={event => { setAddress(event.target.value); setError(''); }}/>
          <p className="mc-muted" id="mc-address-hint">Paste the link from your Memory page. Sign in if prompted. Atlas remembers the address after it connects.</p>
          {error && <p id="mc-address-error" role="alert">{error}</p>}
          <button type="submit" className="mc-primary">Connect directly</button>
          {(saved || current) && <button className="mc-secondary" type="button" onClick={forget}>
            {current ? 'Disconnect from this server' : 'Forget saved address'}
          </button>}
        </form>
      )}
      {!directOnly && <button type="button" className="mc-alternative" onClick={() => goDirect(!direct)}>
        {direct ? 'Use Companion approval instead' : 'Use a Memory address instead'}
      </button>}
    </MemoryDialog>
  );
}
