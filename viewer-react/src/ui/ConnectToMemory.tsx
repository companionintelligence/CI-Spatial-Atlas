import { clearLocalHandoff } from '../story/localHandoff.js';
import { useState, type FormEvent } from 'react';

import { connectionUrlError, forgetMemoryConnection, signInToMemory } from '../memory/auth.js';
import { MemoryDialog } from './ConnectMemorySheet.js';
import { historyConnectHref, memoryAddressFromInput, memoryHost } from './memoryConnectHref.js';
import { forgetHistoryGrant } from '../auth/historyGrant.js';

/**
 * Connect the native shell to a Companion Memory server. The address and the short-lived
 * access token go to the Keychain, so a relaunch opens the memories without asking for the
 * password again. The password is only sent to the server; it is never stored.
 */
export function ConnectToMemory({ connectedUrl, historyScope = false, onClose }: {
  connectedUrl?: string; historyScope?: boolean; onClose: () => void;
}) {
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const memoryUrl = memoryAddressFromInput(window.location.href, address);
    if (!memoryUrl) {
      setError('Enter a Memory app URL or API address without a token.');
      return;
    }
    const problem = connectionUrlError(memoryUrl);
    if (problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    setError(null);

    try {
      await signInToMemory({ memoryUrl, email, password });
      // The Keychain now owns the connection. A sample link, old Memory
      // address or XR handoff would otherwise hide it after a reload.
      clearLocalHandoff();
      window.location.replace(historyConnectHref(window.location.href));
      released();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
      setBusy(false);
    }
  };

  // Leaving can be called off (the page asks when it holds imported files).
  // If it is still here shortly after, give the dialog back.
  const released = () => { window.setTimeout(() => { setBusy(false); onClose(); }, 1500); };

  const disconnect = async () => {
    setBusy(true);
    if (historyScope) {
      if (!connectedUrl || !forgetHistoryGrant(connectedUrl)) {
        setError('This approved Memory could not be disconnected. Reload and try again.');
        setBusy(false);
        return;
      }
      clearLocalHandoff();
      window.location.reload();
      released();
      return;
    }
    clearLocalHandoff();
    try {
      await forgetMemoryConnection();
      window.location.replace(historyConnectHref(window.location.href));
      released();
    } catch {
      setError('Couldn’t remove the saved connection from your device. Try again.');
      setBusy(false);
    }
  };

  if (historyScope) {
    return (
      <MemoryDialog title="Companion Memory" onClose={onClose} busy={busy}>
        <div className="mc-flow">
          <p>Connected to <b>{connectedUrl ? memoryHost(connectedUrl) : 'Companion'}</b>.</p>
          <p className="mc-muted">This tab can read photos and places. Saving to Memory requires a separate sign-in.</p>
          {error && <p role="alert">{error}</p>}
          <button className="mc-primary" type="button" onClick={() => window.location.reload()} disabled={busy}>Refresh memories</button>
          <button className="mc-secondary" type="button" onClick={() => void disconnect()} disabled={busy}>Disconnect</button>
        </div>
      </MemoryDialog>
    );
  }

  return (
    <MemoryDialog title="Companion Memory" onClose={onClose} busy={busy}>
      <form className="mc-flow" onSubmit={submit}>
        {connectedUrl && <p>Connected to <b>{memoryHost(connectedUrl)}</b>.</p>}
        <label>
          Server address
          <input
            type="url"
            inputMode="url"
            autoComplete="url"
            autoCapitalize="none"
            spellCheck={false}
            placeholder="https://memory.example.com/memory?view=list"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            required
          />
        </label>
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </label>
        {error && <span className="atlas-auth-error" role="alert">{error}</span>}
        <div className="mc-row">
          <button className="mc-primary" type="submit" disabled={busy}>
            {busy ? 'Connecting…' : 'Connect'}
          </button>
          <button className="mc-secondary" type="button" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </div>
        {connectedUrl && (
          <button className="mc-secondary" type="button" onClick={disconnect} disabled={busy}>
            Disconnect
          </button>
        )}
        <span className="mc-muted">
          Only this server receives your password. Atlas keeps the access token in your device’s Keychain.
        </span>
      </form>
    </MemoryDialog>
  );
}
