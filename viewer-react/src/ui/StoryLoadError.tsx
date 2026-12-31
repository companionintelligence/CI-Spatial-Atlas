import { useState } from 'react';

import { MEMORY_CONNECTION_REQUIRED } from '../memory/scope.js';
import { MemorySelection } from './MemorySelection.js';
import { isMemoryAuthError } from '../memory/auth.js';
import { memoryConnectAvailable } from '../memory/available.js';
import { portalSignInAvailable, startPortalSignIn } from '../auth/portalReturn.js';
import { AccountLinks, DeleteMemoryAccount } from './DeleteMemoryAccount.js';
import { HistoryGrantConnect } from './HistoryGrantConnect.js';
import { ConnectMemorySheet } from './ConnectMemorySheet.js';
import { ConnectToMemory } from './ConnectToMemory.js';
import { DisconnectMemory } from './DisconnectMemory.js';
import { historyConnectHref, memoryHost } from './memoryConnectHref.js';
import { SAMPLE_STORY_URL, SAVED_SIGN_IN_LATE } from '../story/useStory.js';
import { isNativeShell } from '../native/bridge.js';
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
  const [view, setView] = useState<'problem' | 'sign in' | 'deleting'>('problem');
  const [change, setChange] = useState(false);
  const [portalError, setPortalError] = useState<string | null>(null);
  const canConnect = memoryConnectAvailable(env);
  // The Portal sign-in appears only for the Memory of a build that configures both (VITE_OIDC_*,
  // VITE_MEMORY_URL). Everywhere else the email form is the only sign-in.
  const portal = portalSignInAvailable(env, memoryUrl);

  // Sign in with the Companion account through the Portal. The token comes back to this
  // tab and is filed under this Memory connection (auth/portalReturn.ts).
  const beginPortalSignIn = async () => {
    if (!memoryUrl) return;
    setPortalError(null);
    try {
      await startPortalSignIn(env, memoryUrl);
    } catch (err) {
      setPortalError(err instanceof Error ? err.message : 'Sign-in failed.');
    }
  };

  const sample = new URL(historyConnectHref(window.location.href));
  sample.searchParams.set('story', SAMPLE_STORY_URL);
  const trySample = <a className="mc-sample" href={sample.href} onClick={() => pendingMemoryUrl(null)}>Explore the sample trip</a>;
  const networkIssue = /couldn.?t reach|network|cors/i.test(error ?? '');
  const ownerMayHelp = <>Check your connection and that the server is running. If both are fine, ask its owner to{' '}
    <a href="https://ci.computer/support/companion-atlas#memory" target="_blank" rel="noopener noreferrer">let Atlas connect</a>.</>;
  const changeConnection = <button className="mc-secondary" type="button" onClick={() => setChange(true)}>Change connection</button>;
  const changeSheet = change && <ConnectMemorySheet changing onClose={() => setChange(false)}/>;

  if (error === MEMORY_CONNECTION_REQUIRED) {
    if (canConnect) return <ConnectMemorySheet landing={trySample} onClose={() => window.location.assign(sample.href)}/>;
    return <main className="mc-recovery">
      <section className="mc-body">
        <h1>Open this link in the web app</h1>
        <MemorySelection/>
        <p>This version of Atlas can’t connect to Memory.</p>
        {trySample}
      </section>
    </main>;
  }

  if (historyScope) {
    const unchosen = /^No single approved/.test(error ?? '');
    const renew = unchosen || /expired|connect again|could not resolve your approved Memory \(HTTP 401\)/i.test(error ?? '');
    // Atlas renews the approval before it asks, so a Memory that refuses it would refuse the next one too.
    const refused = !renew && isMemoryAuthError(error);
    return (
      <main className="mc-recovery">
        <section className="mc-body">
          <h1>{renew ? 'Reconnect your Memory' : refused ? 'Your Memory did not let Atlas in' : 'Memory is unavailable'}</h1>
          <MemorySelection/>
          <p role="alert">{unchosen ? error
            : renew ? 'Your approval needs to be renewed. Choose your Memory in Companion and return here.'
            : refused ? 'It may be older than Companion Memory v2026.12.15, or you have no account on it yet. Update it, or sign in to it once in a browser. You can also connect with its address and a password.'
            : networkIssue ? ownerMayHelp : error ?? 'Check your connection and try again.'}</p>
          {!renew && <button className="mc-primary" type="button" onClick={retry}>Try again</button>}
          {renew ? <HistoryGrantConnect renewal/> : changeConnection}
          <DisconnectMemory/>
          {trySample}
          <AccountLinks memoryUrl={memoryUrl}/>
        </section>
        {changeSheet}
      </main>
    );
  }

  const late = error === SAVED_SIGN_IN_LATE;
  // A Memory that the build names would only come back.
  const canDisconnect = late || (memoryUrl !== undefined && memoryUrl !== env.VITE_MEMORY_URL);

  return (
    <main className="mc-recovery">
      <section className="mc-body">
        <h1>{late ? 'Looking for your memories' : authError ? 'Sign in to Memory'
          : memoryUrl ? 'Couldn’t reach Memory' : 'Couldn’t load this story'}</h1>
        {(memoryUrl || late) && <MemorySelection/>}
        {memoryUrl && <p>Server <b>{memoryHost(memoryUrl)}</b></p>}
        {view === 'problem' && (
          <div className="mc-flow">
            <p role="alert">{!canConnect || !authError ? memoryUrl && networkIssue ? ownerMayHelp : error ?? 'Check the link and try again.'
              : env.VITE_MEMORY_URL ? 'Sign in to this server to see your memories.'
              : isNativeShell() ? 'Sign in to this server again, or change the connection to use Companion approval.'
              : 'Sign in to this server, or change the connection to use Companion approval, which lasts longer.'}</p>
            {authError && canConnect && portal && <button className="mc-primary" type="button" onClick={() => void beginPortalSignIn()}>
              Sign in with Companion
            </button>}
            {authError && canConnect && <button className={portal ? 'mc-secondary' : 'mc-primary'} type="button" onClick={() => setView('sign in')}>
              Sign in to Companion Memory
            </button>}
            {portalError && <p role="alert">{portalError}</p>}
            <button className={authError && canConnect ? 'mc-secondary' : 'mc-primary'} type="button" onClick={retry}>Try again</button>
            {memoryUrl && canConnect && changeConnection}
            {canDisconnect && <DisconnectMemory url={memoryUrl}/>}
            {trySample}
            {authError && canConnect && <details>
              <summary>Account options</summary>
              <button className="mc-secondary" type="button" onClick={() => setView('deleting')}>Delete my account</button>
            </details>}
          </div>
        )}
        {view === 'sign in' && memoryUrl && <ConnectToMemory memoryUrl={memoryUrl} onCancel={() => setView('problem')}/>}
        {view === 'deleting' && memoryUrl && <DeleteMemoryAccount memoryUrl={memoryUrl} onClose={() => setView('problem')}/>}
      </section>
      {changeSheet}
    </main>
  );
}
