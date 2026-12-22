import type { MemorySource } from '../memory/client.js';
import { readSecret, removeSecret, writeSecret } from '../memory/nativeKeychain.js';
import { nativePlatform } from '../native/bridge.js';
import { publicHref } from '../native/publicHref.js';

/**
 * Separate, appliance-addressed read grant. The capture/PKCE token is never used here.
 *
 * A browser keeps it for this tab. The phone apps also keep it in the Keychain, so closing the
 * app does not end the approval.
 */
export const HISTORY_CLIENT_ID = 'companion-atlas-history';
const PORTAL = 'https://hub.ci.computer';
const STORAGE_KEY = 'atlas.history.grant';
const EXPIRY_MARGIN_MS = 30_000;

interface StoredGrant {
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  /** Informational only. Every request target is freshly resolved by Portal. */
  approvedMemoryUrl?: string;
  /** Opaque browser-only scope. Rotate on approval, preserve on token renewal. */
  draftScope?: string;
}

export interface HistoryDeviceCode {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  intervalSeconds: number;
  expiresAt: number;
}

function storage(): Storage | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; }
  catch { return null; }
}

function readGrant(): StoredGrant | null {
  try {
    const raw = storage()?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<StoredGrant>;
    if (typeof value.accessToken !== 'string' || !value.accessToken ||
      typeof value.refreshToken !== 'string' || !value.refreshToken ||
      typeof value.expiresAt !== 'number' || !Number.isFinite(value.expiresAt)) return null;
    return value as StoredGrant;
  } catch { return null; }
}

function writeGrant(grant: StoredGrant): void {
  const store = storage();
  if (!store) throw new Error('This browser cannot keep the Companion approval in this tab. Enable session storage and try again.');
  const kept = JSON.stringify({ ...grant, draftScope: grant.draftScope ?? crypto.randomUUID() });
  try { store.setItem(STORAGE_KEY, kept); }
  catch { throw new Error('This browser cannot keep the Companion approval in this tab. Enable session storage and try again.'); }
  // A refresh token works once, so the Keychain has to follow every renewal.
  void writeSecret(STORAGE_KEY, kept);
}

/** Bring the phone apps' approval back at launch. main.tsx awaits this before the first render. */
export async function restoreHistoryGrant(): Promise<void> {
  const kept = readGrant() ? null : await readSecret(STORAGE_KEY);
  if (kept) storage()?.setItem(STORAGE_KEY, kept);
}

export function historyDraftScope(): string | undefined { return readGrant()?.draftScope; }

export function hasHistoryGrant(): boolean { return readGrant() !== null; }

/** Disconnect this addressed grant only. Capture sign-in and saved addresses are untouched. */
export function forgetHistoryGrant(expectedMemoryUrl?: string): boolean {
  const stored = readGrant();
  if (!stored) return false;
  if (expectedMemoryUrl && stored.approvedMemoryUrl !== expectedMemoryUrl) return false;
  try {
    storage()?.removeItem(STORAGE_KEY);
    void removeSecret(STORAGE_KEY);
    return !readGrant();
  } catch { return false; }
}

function validResponseTokens(value: unknown): StoredGrant {
  const doc = value as Record<string, unknown> | null;
  const expiresIn = doc?.expires_in;
  if (!doc || typeof doc.access_token !== 'string' || !doc.access_token ||
    typeof doc.refresh_token !== 'string' || !doc.refresh_token ||
    typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0 ||
    typeof doc.token_type !== 'string' || doc.token_type.toLowerCase() !== 'bearer') {
    throw new Error('Companion returned an invalid history approval. Please try again.');
  }
  return {
    accessToken: doc.access_token,
    refreshToken: doc.refresh_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
}

function safeVerificationUrl(raw: unknown, userCode: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    if (url.origin !== PORTAL || url.username || url.password ||
      url.pathname !== '/device' || typeof userCode !== 'string' ||
      url.searchParams.get('user_code') !== userCode) return null;
    // Only the human-readable code belongs on the approval page.
    return `${PORTAL}/device?user_code=${encodeURIComponent(userCode)}`;
  } catch { return null; }
}

/** What the approval page and the person's list of devices call this copy of Atlas. */
function deviceLabels(): { device_name: string; device_platform: string } {
  const href = globalThis.location?.href ?? '';
  const inApp = publicHref(href) !== href;
  const phone = nativePlatform();
  return {
    device_name: inApp ? 'Atlas app' : 'Atlas browser',
    device_platform: phone === 'ios' ? 'iOS' : phone === 'android' ? 'Android' : inApp ? 'Desktop' : 'Web',
  };
}

/** Request a user code. No account secret or Memory URL is sent in this step. */
export async function beginHistoryGrant(fetchImpl: typeof fetch = fetch, signal?: AbortSignal): Promise<HistoryDeviceCode> {
  // Fail before asking someone to sign in when we cannot keep the result.
  try {
    const store = storage();
    if (!store) throw new Error();
    store.setItem(STORAGE_KEY + '.probe', '1');
    store.removeItem(STORAGE_KEY + '.probe');
  } catch { throw new Error('Allow session storage for Atlas in this browser, then try again.'); }
  let res: Response;
  try {
    res = await fetchImpl(`${PORTAL}/api/auth/device/code`, {
      method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, signal,
      body: JSON.stringify({
        client_id: HISTORY_CLIENT_ID, scope: 'openid profile email', ...deviceLabels(),
      }),
    });
  } catch { throw new Error('Couldn’t reach Companion approval. Check the connection and try again.'); }
  if (!res.ok) throw new Error(`Companion approval is unavailable (HTTP ${res.status}).`);
  const doc = await res.json().catch(() => null) as Record<string, unknown> | null;
  const verificationUrl = safeVerificationUrl(doc?.verification_uri_complete, doc?.user_code);
  if (!doc || typeof doc.device_code !== 'string' || !doc.device_code ||
    typeof doc.user_code !== 'string' || !doc.user_code || !verificationUrl ||
    typeof doc.expires_in !== 'number' || !Number.isFinite(doc.expires_in) || doc.expires_in <= 0 ||
    typeof doc.interval !== 'number' || !Number.isFinite(doc.interval) || doc.interval < 1) {
    throw new Error('Companion returned an invalid approval code. Please try again.');
  }
  return {
    deviceCode: doc.device_code, userCode: doc.user_code,
    verificationUrl, intervalSeconds: doc.interval, expiresAt: Date.now() + doc.expires_in * 1000,
  };
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Approval cancelled.', 'AbortError')); return; }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(new DOMException('Approval cancelled.', 'AbortError')); };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Poll only this grant's device code. The token response never enters a URL. */
export async function awaitHistoryGrant(
  code: HistoryDeviceCode,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  onRetry?: (retrying: boolean) => void,
): Promise<void> {
  let interval = code.intervalSeconds;
  let failures = 0;
  while (Date.now() < code.expiresAt) {
    // Tabs can be suspended outside Atlas. Check the deadline again after the
    // timer fires, without violating the minimum poll interval on return.
    const delay = interval * 1000 * 2 ** Math.min(failures, 2);
    await wait(Math.min(delay, code.expiresAt - Date.now()), signal);
    if (Date.now() >= code.expiresAt) break;
    signal?.throwIfAborted();
    let res: Response;
    try {
      res = await fetchImpl(`${PORTAL}/api/auth/device/token`, {
        method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' }, signal,
        body: JSON.stringify({
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
          device_code: code.deviceCode, client_id: HISTORY_CLIENT_ID,
        }),
      });
    } catch (error) {
      if ((error as { name?: string })?.name === 'AbortError') throw error;
      // A phone may lose its connection while switching to Portal. Keep
      // the same code and back off, rather than discarding a valid approval.
      failures++;
      onRetry?.(true);
      continue;
    }
    if (res.status >= 500 || res.status === 429) {
      failures++;
      onRetry?.(true);
      continue;
    }
    const doc = await res.json().catch(() => null) as Record<string, unknown> | null;
    // Cancellation also wins if the response was already being decoded.
    signal?.throwIfAborted();
    if (failures) { failures = 0; onRetry?.(false); }
    if (res.ok) { writeGrant(validResponseTokens(doc)); return; }
    if (doc?.error === 'authorization_pending') continue;
    if (doc?.error === 'slow_down') { interval += 5; continue; }
    if (doc?.error === 'access_denied') throw new Error('Companion approval was declined.');
    if (doc?.error === 'expired_token') throw new Error('Companion approval expired. Please start again.');
    throw new Error(`Companion approval failed (HTTP ${res.status}).`);
  }
  throw new Error('Companion approval expired. Please start again.');
}

let refreshing: Promise<StoredGrant> | null = null;

async function refreshGrant(fetchImpl: typeof fetch): Promise<StoredGrant> {
  const current = readGrant();
  if (!current) throw new Error('Companion history approval is missing. Connect again.');
  if (current.expiresAt > Date.now() + EXPIRY_MARGIN_MS) return current;
  if (!refreshing) {
    refreshing = (async () => {
      let res: Response;
      try {
        res = await fetchImpl(`${PORTAL}/api/auth/oauth2/token`, {
          method: 'POST', credentials: 'omit',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token', refresh_token: current.refreshToken, client_id: HISTORY_CLIENT_ID,
          }),
        });
      } catch { throw new Error('Couldn’t renew Companion history approval. Check the connection and try again.'); }
      if (!res.ok) throw new Error('Companion history approval expired. Connect again.');
      const renewed = validResponseTokens(await res.json());
      // A disconnect or a new approval while the network was slow takes
      // precedence over a late refresh. Do not resurrect the old session.
      if (readGrant()?.refreshToken !== current.refreshToken) {
        throw new Error('Your Memory connection changed. Reload Atlas to continue.');
      }
      writeGrant({ ...renewed, approvedMemoryUrl: current.approvedMemoryUrl, draftScope: current.draftScope });
      return renewed;
    })().finally(() => { refreshing = null; });
  }
  return refreshing;
}

/** A Portal app address is the only permitted destination for this history JWT. */
export function approvedMemoryApiUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    // Portal returns an app origin, not a pasted Memory page or arbitrary path.
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password ||
      url.search || url.hash || url.pathname !== '/') return null;
    return new URL('/api', url).href.replace(/\/$/, '');
  } catch { return null; }
}

/**
 * Ask Portal which single Memory the person approved. Never accept a target
 * from ?memory=, a build setting, Hub discovery, or session storage here.
 */
export async function approvedHistoryMemory(fetchImpl: typeof fetch = fetch): Promise<MemorySource> {
  const grant = await refreshGrant(fetchImpl);
  let res: Response;
  try {
    res = await fetchImpl(`${PORTAL}/api/users/me/apps?slug=ci-memory`, {
      credentials: 'omit', headers: {
        accept: 'application/json', authorization: `Bearer ${grant.accessToken}`,
      },
    });
  } catch { throw new Error('Couldn’t resolve the approved Companion Memory. Check Portal access and try again.'); }
  if (!res.ok) throw new Error(`Companion could not resolve your approved Memory (HTTP ${res.status}).`);
  const doc = await res.json() as { apps?: unknown };
  if (!Array.isArray(doc.apps) || doc.apps.length !== 1) {
    throw new Error('No single approved Companion Memory is available. Connect again and select one Memory.');
  }
  const app = doc.apps[0] as { slug?: unknown; url?: unknown };
  // Portal has already filtered this addressed response by canonical ci-memory.
  // Its returned slug is the installation's chosen exposure subdomain, which
  // may be e.g. ci-memory-ci-marketplace rather than the canonical app name.
  const url = typeof app.slug === 'string' && app.slug.length > 0
    ? approvedMemoryApiUrl(app.url) : null;
  if (!url) throw new Error('Companion returned an invalid approved Memory address.');
  const current = readGrant();
  if (current?.accessToken !== grant.accessToken) {
    throw new Error('Your Memory connection changed. Reload Atlas to continue.');
  }
  writeGrant({ ...current, approvedMemoryUrl: url });
  return { url, token: grant.accessToken, historyScope: true };
}
