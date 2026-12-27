import { useState, type FormEvent } from 'react';

import { endHistoryGrant } from '../auth/historyGrant.js';
import { connectionUrlError, signInToMemory } from '../memory/auth.js';
import { isNativeShell } from '../native/bridge.js';
import { APPROVAL_LEFT, keyLeft, type StillListed } from '../story/disconnectMemory.js';
import { clearLocalHandoff } from '../story/localHandoff.js';
import { StillListedDialog } from './DisconnectMemory.js';
import { historyConnectHref, memoryAddressFromInput } from './memoryConnectHref.js';

/**
 * Sign in to a Companion Memory by its address. The password goes to that server alone and is never
 * kept. The phone apps then keep a key of their own (auth/deviceKey.ts), so the sign-in lasts. A
 * browser tab has only the login token, which runs out after a few minutes.
 *
 * With `memoryUrl` it signs in again to the Memory that Atlas is already connected to.
 */
export function ConnectToMemory({ memoryUrl: connected, onCancel, onSignedIn }: {
  memoryUrl?: string; onCancel?: () => void;
  /** Optional isolated view. Its short-lived session ends with that view. */
  onSignedIn?: (url: string, token: string) => void;
}) {
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [left, setLeft] = useState<StillListed | null>(null);

  const openMemories = () => {
    if (connected) window.location.reload();
    // A sample link or an old Memory address would otherwise hide the new connection.
    else window.location.replace(historyConnectHref(window.location.href));
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const memoryUrl = connected ?? memoryAddressFromInput(window.location.href, address);
    const problem = !memoryUrl ? 'Enter the address of your Memory, without a password or token in it.'
      : connected ? null : connectionUrlError(memoryUrl);
    if (!memoryUrl || problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    setError(null);

    try {
      const signedIn = await signInToMemory({ memoryUrl, email, password, persist: !onSignedIn });
      setPassword('');
      if (onSignedIn) return onSignedIn(memoryUrl, signedIn.accessToken);
      let still = signedIn.left ? keyLeft(signedIn.left) : null;
      if (isNativeShell()) {
        // The new sign-in takes the place of an approval, which would come back once it ends.
        if (!await endHistoryGrant().catch(() => true)) still = APPROVAL_LEFT;
        await clearLocalHandoff();
      }
      if (!signedIn.notice && !still) return openMemories();
      setNotice(signedIn.notice ?? 'You are signed in.');
      setLeft(still);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
      setBusy(false);
    }
  };

  if (notice) return (
    <div className="mc-flow">
      <p role="status">{notice}</p>
      <button className="mc-primary" type="button" onClick={openMemories}>Open my memories</button>
      {left && <StillListedDialog title="Signed in" replaced left={left} onDone={() => setLeft(null)}/>}
    </div>
  );

  return (
    <form className="mc-flow" onSubmit={submit}>
      {!connected && <label>
        Memory address
        <input
          type="url"
          inputMode="url"
          autoComplete="url"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="https://memory.example.com"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
          required
        />
      </label>}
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
      {error && <p role="alert">{error}</p>}
      <div className="mc-row">
        <button className="mc-primary" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        {onCancel && <button className="mc-secondary" type="button" onClick={onCancel} disabled={busy}>Cancel</button>}
      </div>
      <p className="mc-muted">Your password goes only to this server. {onSignedIn
        ? 'This sign-in lasts only for the room review.' : isNativeShell()
        ? 'Atlas stays signed in with a key of its own, in this device’s secure storage, until you disconnect.'
        : 'In a browser, this sign-in lasts a few minutes.'}</p>
    </form>
  );
}
