import { useEffect, useRef, useState } from 'react';
import { awaitHistoryGrant, beginHistoryGrant, hasHistoryGrant, type HistoryDeviceCode } from '../auth/historyGrant.js';
import { isNativeShell } from '../native/bridge.js';
import { disconnectMemory } from '../story/disconnectMemory.js';
import { clearLocalHandoff } from '../story/localHandoff.js';
import { pendingMemoryUrl } from '../story/rememberedMemory.js';
import { historyConnectHref } from './memoryConnectHref.js';
import { ClockIcon, LockIcon } from './icons.js';
import './MemoryConnection.css';

type Step = 'ready' | 'request' | 'approval' | 'loading' | 'expired' | 'failed';

/** Portal issues one short-lived code per explicit request. No timer, opener
 * or navigation may keep using the previous code after cancellation. */
export function HistoryGrantConnect({ renewal = false }: { renewal?: boolean }) {
  const [step, setStep] = useState<Step>('ready');
  const [code, setCode] = useState<HistoryDeviceCode | null>(null);
  const [networkRetry, setNetworkRetry] = useState(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const approvalLink = useRef<HTMLAnchorElement>(null);
  const primary = useRef<HTMLButtonElement>(null);

  useEffect(() => () => controller.current?.abort(), []);

  useEffect(() => {
    if (step !== 'approval' || !code) {
      if (step === 'failed' || step === 'expired') primary.current?.focus();
      return;
    }
    approvalLink.current?.focus();
    const pending = controller.current;
    const update = () => {
      if (!pending || pending.signal.aborted || pending !== controller.current) return;
      const remaining = Math.ceil((code.expiresAt - Date.now()) / 1000);
      if (remaining <= 0) {
        pending.abort();
        setStep('expired');
        setCode(null);
      } else setSeconds(remaining);
    };
    // A mobile browser often freezes the timer while Portal is in front.
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [code, step]);

  const openHistory = () => {
    setStep('loading');
    pendingMemoryUrl(null);
    clearLocalHandoff();
    // useStory resolves the approved server exactly once, on load. The origin
    // can never come from a pasted address or a previously remembered URL.
    window.location.assign(historyConnectHref(window.location.href));
  };

  const disconnect = () => void disconnectMemory().catch((err: Error) => {
    setError(err.message);
    setStep('failed');
  });

  const start = async () => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const { signal } = current;
    setStep('request');
    setError('');
    setCode(null);
    setNetworkRetry(false);
    const timeout = window.setTimeout(() => {
      if (signal.aborted) return;
      current.abort();
      setError('Companion took too long to respond. Check your connection and try again.');
      setStep('failed');
    }, 20_000);
    try {
      const pending = await beginHistoryGrant(fetch, signal);
      window.clearTimeout(timeout);
      if (signal.aborted) return;
      setSeconds(Math.ceil((pending.expiresAt - Date.now()) / 1000));
      setCode(pending);
      setStep('approval');
      // Open the prefilled page when the browser still counts this as a
      // user gesture. The same link stays available if a popup is blocked.
      if (navigator.userActivation?.isActive) {
        try { window.open(pending.verificationUrl, '_blank', 'noopener,noreferrer'); }
        catch { /* The person can still follow the approval link below. */ }
      }
      await awaitHistoryGrant(pending, signal, fetch, setNetworkRetry);
      if (!signal.aborted) openHistory();
    } catch (caught) {
      if (signal.aborted) return;
      const message = caught instanceof Error ? caught.message : 'Companion approval failed.';
      setCode(null);
      setError(message);
      setStep(message.includes('expired') ? 'expired' : 'failed');
    } finally {
      window.clearTimeout(timeout);
    }
  };

  const cancel = () => {
    controller.current?.abort();
    setCode(null);
    setStep('ready');
    requestAnimationFrame(() => primary.current?.focus());
  };

  if (step === 'request' || step === 'loading') return (
    <div className="mc-flow">
      <p role="status">{step === 'request' ? 'Requesting a secure code…' : 'Approved. Loading your memories…'}</p>
      {step === 'request' && <button className="mc-secondary" type="button" onClick={cancel}>Cancel</button>}
    </div>
  );

  if (step === 'approval' && code) return (
    <section className="mc-flow" aria-label="Companion history approval">
      <p>Match the code, pick your Memory and choose <b>Connect this device</b>. Then return to Atlas.</p>
      <div className="mc-code">
        <strong>{code.userCode}</strong>
        <span role="timer"><ClockIcon aria-hidden="true"/> {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left</span>
      </div>
      <a ref={approvalLink} className="mc-primary" href={code.verificationUrl} target="_blank" rel="noopener noreferrer">
        Open Companion approval <span aria-hidden="true">↗</span>
      </a>
      <p className="mc-muted" role="status">{networkRetry
        ? 'Connection interrupted. Atlas will keep checking this code.'
        : 'Waiting for approval. Keep Atlas open.'}</p>
      <div className="mc-row">
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="button" onClick={() => void start()}>Get a new code</button>
      </div>
    </section>
  );

  const canResume = !renewal && step === 'ready' && hasHistoryGrant();
  return (
    <section className="mc-flow" aria-label="Companion history approval">
      {step === 'ready' && !renewal && <>
        <p>{canResume ? 'Atlas already has approval. Resume your Memory or choose a different one in Companion.'
          : 'If you have a Companion Memory, see its photos and places on the globe. Choose it in Companion, then return to Atlas.'}</p>
        <p className="mc-muted mc-privacy"><LockIcon aria-hidden="true"/>
          Read-only access, {isNativeShell() ? 'kept on this device until you disconnect' : 'in this tab'}. Your messages stay private.</p>
      </>}
      {step === 'expired' && <p role="alert">This code expired. Get a new code and close the old approval page.</p>}
      {step === 'failed' && <p role="alert">{error}</p>}
      {canResume && <button className="mc-primary" type="button" onClick={openHistory}>Resume approved Memory</button>}
      <button ref={primary} className={canResume ? 'mc-secondary' : 'mc-primary'} type="button" onClick={() => void start()}>
        {step === 'failed' || step === 'expired' ? 'Get a new code' : renewal ? 'Renew approval' :
          canResume ? 'Choose another Memory' : 'Connect with Companion'}
      </button>
      {step === 'ready' && !renewal && <p className="mc-notice">Opens Companion in {isNativeShell() ? 'your browser' : 'a new tab'}.</p>}
      {(renewal || canResume) && hasHistoryGrant() && <button className="mc-secondary" type="button" onClick={disconnect}>Disconnect</button>}
      {step === 'failed' && window.location.origin !== 'https://atlas.ci.computer' &&
        <a className="mc-secondary" href="https://atlas.ci.computer/" target="_blank" rel="noopener noreferrer">Open hosted Atlas ↗</a>}
      {step === 'ready' && !renewal && !canResume &&
        <a className="mc-alternative" href="https://ci.computer/memory" target="_blank" rel="noopener noreferrer">What is Companion Memory?</a>}
    </section>
  );
}
