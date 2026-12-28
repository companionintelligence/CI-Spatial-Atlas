import { parseVisitPair, type Comparison } from './review.js';

const prefix = '#spatial-review?';
export function sourceOrigin(hash: string): string | null {
  if (!hash.startsWith(prefix)) return null;
  const params = new URLSearchParams(hash.slice(prefix.length));
  const from = params.get('from');
  if (!from || hash !== prefix + new URLSearchParams({ from }).toString()) return null;
  try {
    const { origin, protocol, hostname } = new URL(from);
    const loopback = protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1');
    return origin === from && (protocol === 'https:' || loopback) ? origin : null;
  } catch {
    return null;
  }
}

export interface Selection { objectId: string; record: 'a' | 'b' }
type SharedPair = Comparison & { selection?: Selection };

export function sharedPair(input: unknown): SharedPair {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).length !== ('selection' in input ? 3 : 2) ||
    !('type' in input) || input.type !== 'companion.review.open.v1' || !('pair' in input)) {
    throw new Error('Invalid review');
  }
  const result = parseVisitPair(input.pair);
  for (const visit of [result.before, result.after]) {
    if (visit.objects.some(o => o.earth !== null || o.evidenceId !== null)) {
      throw new Error('Review may only contain room coordinates');
    }
  }
  if (!('selection' in input)) return result;
  const point = input.selection;
  if (!point || typeof point !== 'object' || Array.isArray(point) || Object.keys(point).length !== 2 ||
    !('record' in point) || (point.record !== 'a' && point.record !== 'b') ||
    !('objectId' in point) || typeof point.objectId !== 'string' ||
    !result.changes.some(item => item.objectId === point.objectId)) {
    throw new Error('Invalid selection');
  }
  return { ...result, selection: { record: point.record, objectId: point.objectId } };
}

/** One private port, one immutable projection. Only Memory can extend its visibility. */
export function listenForReview(
  origin: string, currentAccount: () => boolean, render: (pair: SharedPair) => void, clear: () => void,
) {
  const { port1, port2 } = new MessageChannel();
  const listeners = new AbortController();
  const { signal } = listeners;
  let readyTimer: ReturnType<typeof setTimeout> | undefined;
  let notify: ((message: string, origin: string, ports: MessagePort[]) => void) | undefined;
  let sent = false;
  let open = false;
  let until = Date.now() + 90_000;
  let elapsed = performance.now() + 90_000;
  const active = () => {
    try {
      return !signal.aborted && Date.now() < until && performance.now() < elapsed &&
        (!open || !document.hidden) && currentAccount();
    } catch { return false; }
  };

  function close() {
    if (signal.aborted) return;
    listeners.abort();
    clearInterval(watch);
    clearTimeout(readyTimer);
    notify = undefined;
    port1.onmessage = port1.onmessageerror = null;
    if (sent) port1.postMessage('companion.review.closed.v1');
    else port2.close();
    port1.close();
    clear();
  }
  function check() { if (!active()) close(); }

  const watch = setInterval(check, 500);
  window.addEventListener('pagehide', close, { signal });
  window.addEventListener('hashchange', close, { signal });
  window.addEventListener('pageshow', check, { signal });
  // A popup can start hidden or briefly lose visibility during a tab transition.
  // Wait before requesting private data. Once received, hiding still clears it immediately.
  function visibility() {
    clearTimeout(readyTimer);
    if (!active()) return close();
    if (sent || document.hidden || !notify) return;
    readyTimer = setTimeout(() => {
      if (!active()) return close();
      if (document.hidden || !notify) return;
      try {
        notify('companion.review.ready.v1', origin, [port2]);
        sent = true;
        notify = undefined;
      } catch { close(); }
    }, 450);
  }
  document.addEventListener('visibilitychange', visibility, { signal });
  port1.onmessageerror = close;
  port1.onmessage = ({ data, ports }) => {
    if (!active() || document.hidden || ports.length) return close();
    if (open && data !== 'companion.review.renew.v1') return close();
    until = Date.now() + 60_000;
    elapsed = performance.now() + 60_000;
    if (!open) {
      open = true;
      try { render(sharedPair(data)); }
      catch { close(); }
    }
  };
  // Do not send a second ready message when React probes mount and teardown in Strict Mode.
  queueMicrotask(() => {
    if (!active()) return close();
    try {
      // Retain only the ability to post the handshake while waiting for the foreground.
      notify = window.opener.postMessage.bind(window.opener);
      window.opener = null;
    } catch { return close(); }
    visibility();
  });
  return { active, close, signal };
}
