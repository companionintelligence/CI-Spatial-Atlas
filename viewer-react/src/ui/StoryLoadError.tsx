import { useState, type FormEvent } from 'react';

import { isMemoryAuthError, nativeMemoryUrl, signInToMemory } from '../memory/auth.js';
import { portalSignInAvailable, startPortalSignIn } from '../auth/portalReturn.js';
import { DeleteMemoryAccount } from './DeleteMemoryAccount.js';
import { HistoryGrantConnect } from './HistoryGrantConnect.js';
import { ConnectMemorySheet } from './ConnectMemorySheet.js';
import { historyConnectHref, memoryHost } from './memoryConnectHref.js';
import { SAMPLE_STORY_URL } from '../story/useStory.js';
import { isNativeShell } from '../native/bridge.js';
import { disconnectMemory } from '../story/disconnectMemory.js';
import { pendingMemoryUrl } from '../story/rememberedMemory.js';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;

function retry(): void {
  window.location.reload();
}

/**
 * A recovery-first load failure. A blank globe cannot tell a user whether the
 * server is empty, offline, or unauthorised; this keeps those outcomes distinct
 * and gives live-memory users a path back into the product.
 */
export function StoryLoadError({ error, memoryUrl, historyScope = false }: {
  error: string | null; memoryUrl?: string; historyScope?: boolean;
}) {
  const authError = Boolean(memoryUrl) && isMemoryAuthError(error);
  const [change, setChange] = useState(false);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  // The Portal sign-in appears only when this build configures it (VITE_OIDC_*); otherwise
  // the email form is the only sign-in, as before.
  const portal = portalSignInAvailable(env);

  // Sign in with the Companion account through the Portal. The token comes back to this
  // tab and is filed under this Memory connection (auth/portalReturn.ts).
  const beginPortalSignIn = async () => {
    if (!memoryUrl) return;
    setSignInError(null);
    try {
      await startPortalSignIn(env, memoryUrl);
    } catch (err) {
      setSignInError(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!memoryUrl || !email || !password) return;

    setBusy(true);
    setSignInError(null);

    try {
      await signInToMemory({ memoryUrl, email, password });
      window.location.reload();
    } catch (err) {
      setSignInError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const sample = new URL(historyConnectHref(window.location.href));
  sample.searchParams.set('story', SAMPLE_STORY_URL);
  const trySample = <a className="mc-sample" href={sample.href} onClick={() => pendingMemoryUrl(null)}>Explore the sample trip</a>;
  const networkIssue = /couldn.?t reach|network|cors/i.test(error ?? '');

  if (historyScope) {
    const expired = isMemoryAuthError(error) || /expired|connect again/i.test(error ?? '');
    return (
      <main className="mc-recovery">
        <section className="mc-body">
          <h1>{expired ? 'Reconnect your Memory' : 'Memory is unavailable'}</h1>
          <p role="alert">{expired ? 'Your approval needs to be renewed. Choose your Memory in Companion and return here.'
            : networkIssue ? 'Check your connection. If the server is online, ask its owner to allow this Atlas address in the Memory app settings.'
            : error ?? 'Check your connection and try again.'}</p>
          {!expired && <button className="mc-primary" type="button" onClick={retry}>Try again</button>}
          {expired ? <HistoryGrantConnect renewal /> :
            <button className="mc-secondary" type="button" onClick={() => setChange(true)}>Change connection</button>}
          {trySample}
        </section>
        {change && <ConnectMemorySheet onClose={() => setChange(false)} />}
      </main>
    );
  }

  return (
    <main className="mc-recovery">
      <section className="mc-body">
        <h1>{authError ? 'Sign in to Memory' : memoryUrl ? 'Couldn’t reach Memory' : 'Couldn’t load this story'}</h1>
        {memoryUrl && <p>Server <b>{memoryHost(memoryUrl)}</b></p>}
        {!deleting && !open && (
          <div className="mc-flow">
            <p role="alert">{authError
              ? 'Sign in to this server, or change the connection to use Companion approval.'
              : memoryUrl && networkIssue ? 'Check the server address and connection. The server must allow access from this Atlas app.'
              : error ?? 'Check the link and try again.'}</p>
            {authError && portal && <button className="mc-primary" type="button" onClick={() => void beginPortalSignIn()}>
              Sign in with Companion
            </button>}
            {authError && <button className={portal ? 'mc-secondary' : 'mc-primary'} type="button" onClick={() => setOpen(true)}>
              Sign in to Companion Memory
            </button>}
            {signInError && <p role="alert">{signInError}</p>}
            <button className={authError ? 'mc-secondary' : 'mc-primary'} type="button" onClick={retry}>Try again</button>
            {memoryUrl && <button className="mc-secondary" type="button" onClick={() => setChange(true)}>Change connection</button>}
            {/* A saved sign-in comes back at every launch, so this page has to be able to end it. */}
            {nativeMemoryUrl() && <button className="mc-secondary" type="button" onClick={() => void disconnectMemory()}>Disconnect</button>}
            {trySample}
            {authError && memoryUrl && <details>
              <summary>Account options</summary>
              <button className="mc-secondary" type="button" onClick={() => setDeleting(true)}>Delete my account</button>
            </details>}
          </div>
        )}
        {authError && open && (
          <form className="mc-flow" onSubmit={submit}>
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
            {signInError && <span className="atlas-auth-error" role="alert">{signInError}</span>}
            <div className="mc-row">
              <button className="mc-primary" type="submit" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>
              <button className="mc-secondary" type="button" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </button>
            </div>
            <span className="mc-muted">{isNativeShell()
              ? 'Only this server receives your password. Atlas keeps the access token in your device’s secure storage.'
              : 'Your access token stays in this browser tab and is never added to the URL.'}</span>
          </form>
        )}
        {authError && deleting && memoryUrl && (
          <DeleteMemoryAccount memoryUrl={memoryUrl} onClose={() => setDeleting(false)} />
        )}
      </section>
      {change && <ConnectMemorySheet onClose={() => setChange(false)} />}
    </main>
  );
}
