import { useState, type FormEvent } from 'react';

import { forgetHistoryGrant } from '../auth/historyGrant.js';
import { connectionUrlError, signInToMemory } from '../memory/auth.js';
import { clearLocalHandoff } from '../story/localHandoff.js';
import { historyConnectHref, memoryAddressFromInput } from './memoryConnectHref.js';

/**
 * Sign the phone apps in to a Companion Memory server by its address. The address and the
 * short-lived access token go to the Keychain, so a relaunch opens the memories without asking
 * for the password again. The password is only sent to the server; it is never stored.
 */
export function ConnectToMemory() {
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const memoryUrl = memoryAddressFromInput(window.location.href, address);
    const problem = memoryUrl ? connectionUrlError(memoryUrl) : 'Enter a Memory app URL or API address without a token.';
    if (!memoryUrl || problem) {
      setError(problem);
      return;
    }

    setBusy(true);
    setError(null);

    try {
      await signInToMemory({ memoryUrl, email, password });
      // The Keychain now owns the connection. An earlier approval, a sample link, an old Memory
      // address or an XR handoff would otherwise hide it or come back after it.
      forgetHistoryGrant();
      clearLocalHandoff();
      window.location.replace(historyConnectHref(window.location.href));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
      setBusy(false);
    }
  };

  return (
    <form className="mc-flow" onSubmit={submit}>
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
      <button className="mc-primary" type="submit" disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</button>
      <span className="mc-muted">
        Only this server receives your password. Atlas keeps the access token in your device’s secure storage.
      </span>
    </form>
  );
}
