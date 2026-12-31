import { useEffect, useRef, useState } from 'react';
import {
  awaitHistoryGrant, beginHistoryGrant, cancelHistoryApproval, hasHistoryGrant, pendingHistoryApproval,
  type HistoryDeviceCode,
} from '../auth/historyGrant.js';
import { endMemoryConnection, nativeMemoryUrl } from '../memory/auth.js';
import { isNativeShell } from '../native/bridge.js';
import { closeInAppBrowser, openInAppBrowser } from '../native/inAppBrowser.js';
import { keyLeft, type StillListed } from '../story/disconnectMemory.js';
import { clearLocalHandoff } from '../story/localHandoff.js';
import { pendingMemoryUrl } from '../story/rememberedMemory.js';
import { DisconnectMemory, StillListedDialog } from './DisconnectMemory.js';
import { historyConnectHref } from './memoryConnectHref.js';
import { ClockIcon, LockIcon } from './icons.js';
import './MemoryConnection.css';

type Step = 'ready' | 'request' | 'approval' | 'not saved' | 'loading' | 'expired' | 'failed';

// useStory resolves the approved server exactly once, on load. The origin
// can never come from a pasted address or a previously remembered URL.
const loadApproved = () => window.location.assign(historyConnectHref(window.location.href));

/**
 * Portal issues one short-lived code per explicit request. Closing this view keeps the code, and
 * opening it again carries on with it. Cancel drops it: no timer, opener or navigation may keep
 * using it after that.
 *
 * With `keepSignIn` the approval is only for the view that asks, and Atlas stays signed in as it was.
 */
export function HistoryGrantConnect({ renewal = false, onClose, focused = false, keepSignIn = false, onApproved = loadApproved }: {
  renewal?: boolean; onClose?: () => void; focused?: boolean; keepSignIn?: boolean; onApproved?: () => void;
}) {
  const [code, setCode] = useState<HistoryDeviceCode | null>(pendingHistoryApproval);
  const [step, setStep] = useState<Step>(code ? 'approval' : 'ready');
  const [networkRetry, setNetworkRetry] = useState(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  /** Whether the approval page opens over the app. Until that fails, the phone apps are taken to have that. */
  const [inApp, setInApp] = useState(isNativeShell);
  const [left, setLeft] = useState<StillListed | null>(null);
  const controller = useRef<AbortController | null>(null);
  const approvalLink = useRef<HTMLAnchorElement>(null);
  const primary = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (code) void attempt((signal) => follow(code, signal));
    return () => controller.current?.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    update();
    // A mobile browser often freezes the timer while Portal is in front.
    const timer = window.setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [code, step]);

  /** Run one approval in place of the last one, and show why it failed unless it was called off. */
  const attempt = async (run: (signal: AbortSignal) => Promise<void>) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    try {
      await run(current.signal);
    } catch (caught) {
      if (current.signal.aborted) return;
      const message = caught instanceof Error ? caught.message : 'Companion approval failed.';
      setCode(null);
      setError(message);
      setStep(message.includes('expired') ? 'expired' : 'failed');
    }
  };

  const openHistory = async () => {
    setStep('loading');
    pendingMemoryUrl(null);
    // On a phone a saved password sign-in opens first, so the approval takes its place.
    const replaced = keepSignIn ? undefined : nativeMemoryUrl();
    const ended = !replaced || await endMemoryConnection();
    await clearLocalHandoff();
    if (ended) onApproved();
    else setLeft(keyLeft(replaced));
  };

  const follow = async (pending: HistoryDeviceCode, signal: AbortSignal) => {
    const saved = await awaitHistoryGrant(pending, signal, fetch, setNetworkRetry);
    void closeInAppBrowser();
    if (signal.aborted) return;
    setCode(null);
    if (saved) await openHistory();
    else setStep('not saved');
  };

  const showApproval = async (url: string) => {
    if (inApp) setInApp(await openInAppBrowser(url));
    // Open the prefilled page when the browser still counts this as a
    // user gesture. The same link stays available if a popup is blocked.
    else if (navigator.userActivation?.isActive) {
      try { window.open(url, '_blank', 'noopener,noreferrer'); }
      catch { /* The person can still follow the approval link below. */ }
    }
  };

  const start = () => attempt(async (signal) => {
    setStep('request');
    setError('');
    setCode(null);
    setNetworkRetry(false);
    const timeout = window.setTimeout(() => {
      if (signal.aborted) return;
      controller.current?.abort();
      setError('Companion took too long to respond. Check your connection and try again.');
      setStep('failed');
    }, 20_000);
    try {
      const pending = await beginHistoryGrant(fetch, signal);
      window.clearTimeout(timeout);
      setCode(pending);
      setStep('approval');
      void showApproval(pending.verificationUrl);
      await follow(pending, signal);
    } finally {
      window.clearTimeout(timeout);
    }
  });

  const cancel = () => {
    controller.current?.abort();
    cancelHistoryApproval();
    setCode(null);
    setStep('ready');
    requestAnimationFrame(() => primary.current?.focus());
  };

  const openApproved = (
    <button className="mc-primary" type="button" onClick={() => void attempt(openHistory)}>Open my memories</button>
  );

  if (step === 'request' || step === 'loading') return (
    <div className="mc-flow">
      <p role="status">{step === 'request' ? 'Getting a code from Companion…' : 'Opening your memories…'}</p>
      {step === 'request' && <button className="mc-secondary" type="button" onClick={cancel}>Cancel</button>}
      {left && <StillListedDialog title="Connected" replaced left={left} onDone={onApproved}/>}
    </div>
  );

  if (step === 'not saved') return (
    <div className="mc-flow">
      <p role="status">You are connected, but this device could not save the approval. You will need to approve Atlas again next time.</p>
      {openApproved}
    </div>
  );

  if (step === 'approval' && code) return (
    <section className="mc-flow" aria-label="Companion history approval">
      <p>Check that the code matches, pick your Memory and choose <b>Connect this device</b>.</p>
      <div className="mc-code">
        <strong>{code.userCode}</strong>
        <span role="timer"><ClockIcon aria-hidden="true"/> {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} left</span>
      </div>
      <a ref={approvalLink} className="mc-primary" href={code.verificationUrl} target="_blank" rel="noopener noreferrer"
        onClick={event => {
          if (!inApp) return;
          event.preventDefault();
          void showApproval(code.verificationUrl);
        }}>
        Open Companion approval {!inApp && <span aria-hidden="true">↗</span>}
      </a>
      <p className="mc-muted" role="status">{networkRetry
        ? 'Connection interrupted. Atlas will keep checking this code.'
        : 'Waiting for approval. Come back to Atlas when you have approved it.'}</p>
      <div className="mc-row">
        <button type="button" onClick={cancel}>Cancel</button>
        <button type="button" onClick={() => void start()}>Get a new code</button>
      </div>
    </section>
  );

  const approved = !renewal && hasHistoryGrant();
  const first = step === 'ready' && !renewal && !approved;
  return (
    <section className="mc-flow" aria-label="Companion history approval">
      {first && focused && <p>Choose your Memory in Companion to see photos and places for this selection.</p>}
      {first && !focused && <p>
        Companion Memory keeps your photos, messages, calendars and places in one private timeline, on a computer
        you own. Connect it to see them on the globe. Atlas works without it.
      </p>}
      {step === 'ready' && approved && <p>Atlas has your approval. Open your memories, or choose another Memory in Companion.</p>}
      {step === 'ready' && !renewal && <p className="mc-muted mc-privacy"><LockIcon aria-hidden="true"/>
        Read-only access{isNativeShell() ? '' : ', for this tab'}. Your messages stay private.</p>}
      {step === 'expired' && <p role="alert">This code expired. Get a new code and close the old approval page.</p>}
      {step === 'failed' && <p role="alert">{error}</p>}
      {approved && openApproved}
      <button ref={primary} className={approved ? 'mc-secondary' : 'mc-primary'} type="button" onClick={() => void start()}>
        {step === 'failed' || step === 'expired' ? 'Get a new code' : renewal ? 'Renew approval' :
          approved ? 'Choose another Memory' : 'Connect with Companion'}
      </button>
      {first && <p className="mc-notice">You approve this in your Companion account{isNativeShell() ? '' : ', in a new tab'}.</p>}
      {approved && <DisconnectMemory/>}
      {first && !focused && <div className="mc-row">
        {onClose && <button type="button" onClick={onClose}>Not now</button>}
        <a href="https://ci.computer/memory" target="_blank" rel="noopener noreferrer">
          Get Companion Memory <span aria-hidden="true">↗</span>
        </a>
      </div>}
    </section>
  );
}
