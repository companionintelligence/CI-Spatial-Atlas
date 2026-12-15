import { useEffect, useRef, useState } from 'react';
import {
  approvedHistoryMemory, awaitHistoryGrant, beginHistoryGrant, hasHistoryGrant,
  type HistoryDeviceCode,
} from '../auth/historyGrant.js';

/** Start a separate, person-approved history connection without asking for a server address. */
export function HistoryGrantConnect() {
  const [code, setCode] = useState<HistoryDeviceCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const finish = async () => {
    await approvedHistoryMemory();
    // This approval chooses the Memory in Portal. A prior pasted URL or story
    // must not override that choice when the viewer reloads.
    const next = new URL(window.location.href);
    for (const key of ['memory', 'story', 'token', 'apiKey']) next.searchParams.delete(key);
    window.location.assign(next.href);
  };

  const start = async () => {
    controller.current?.abort();
    const signal = new AbortController();
    controller.current = signal;
    setBusy(true);
    setError(null);
    setCode(null);
    try {
      const pending = await beginHistoryGrant();
      if (signal.signal.aborted) return;
      setCode(pending);
      await awaitHistoryGrant(pending, signal.signal);
      if (signal.signal.aborted) return;
      await finish();
    } catch (caught) {
      if (!signal.signal.aborted) setError(caught instanceof Error ? caught.message : 'Companion approval failed.');
    } finally {
      if (!signal.signal.aborted) setBusy(false);
    }
  };

  const retry = async () => {
    setBusy(true);
    setError(null);
    try { await finish(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Couldn’t load the approved Memory.'); }
    finally { setBusy(false); }
  };

  return (
    <section aria-label="Companion history approval">
      <p className="atlas-auth-note">Choose one Companion Memory in Portal to show its located history here.</p>
      <button className="atlas-btn primary" type="button" disabled={busy} onClick={() => void start()}>
        {busy ? 'Waiting for approval…' : 'Connect with Companion'}
      </button>
      {code && busy && (
        <p className="atlas-auth-note" role="status">
          <a href={code.verificationUrl} target="_blank" rel="noopener noreferrer">Open Companion approval</a>
          {' '}and enter code <strong>{code.userCode}</strong>. Select the Memory you want Atlas to read.
        </p>
      )}
      {hasHistoryGrant() && !busy && (
        <button className="atlas-btn ghost" type="button" onClick={() => void retry()}>
          Retry approved Memory
        </button>
      )}
      {error && <span className="atlas-auth-error" role="alert">{error}</span>}
    </section>
  );
}
