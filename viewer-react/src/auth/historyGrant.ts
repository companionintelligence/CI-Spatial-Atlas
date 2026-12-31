import type { MemorySource } from '../memory/client.js';
import { isNativeShell, nativePlatform } from '../native/bridge.js';
import { publicHref } from '../native/publicHref.js';
import { thisDevice } from '../native/wording.js';
import { forgetSaved, readSaved, save } from './savedSecrets.js';

/**
 * Separate, appliance-addressed read grant. The capture/PKCE token is never used here.
 *
 * A browser keeps it for this tab. The phone apps also keep it in the Keychain, so closing the
 * app does not end the approval.
 */
export const HISTORY_CLIENT_ID = 'companion-atlas-history';
const PORTAL = 'https://hub.ci.computer';
const STORAGE_KEY = 'atlas.history.grant';
const PENDING_KEY = 'atlas.history.pending';
const EXPIRY_MARGIN_MS = 30_000;
const DISCONNECT_LIMIT_MS = 5000;
/** How long a renewal waits for another tab with newer tokens. */
const OTHER_TABS_LIMIT_MS = 250;
/** How long a launch waits to hear whether a code was approved while Atlas was closed. */
const LAUNCH_LIMIT_MS = 4000;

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

/** The code the person was sent to approve. The phone apps also save it, in case the phone closes Atlas meanwhile. */
let pending: HistoryDeviceCode | null = null;
/** Secure storage had not answered yet when Atlas last asked for the approval. */
let unanswered = false;
/** What secure storage is doing with the approval. */
let storing: Promise<unknown> = Promise.resolve();

/** One job at a time. A save that finds a later one in its place would take itself for refused, and remove both. */
function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const done = storing.then(job);
  storing = done.catch(() => undefined);
  return done;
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

const cannotKeep = (): Error => new Error(isNativeShell()
  ? 'This device did not let Atlas save the approval. Try again.'
  : 'This browser did not let Atlas save the approval. Allow storage for this site, then try again.');

/** Keep the grant for this run, and on a phone for later ones. False when the phone refused to save it. */
function writeGrant(grant: StoredGrant): Promise<boolean> {
  const store = storage();
  if (!store) throw cannotKeep();
  const kept = JSON.stringify({ ...grant, draftScope: grant.draftScope ?? crypto.randomUUID() });
  try { store.setItem(STORAGE_KEY, kept); }
  catch { throw cannotKeep(); }
  if (!isNativeShell()) return Promise.resolve(true);
  return inTurn(async () => {
    const saved = await save(STORAGE_KEY, kept);
    // A refresh token works once, so the saved copy follows every renewal. An older one would end
    // the approval at the next launch.
    if (saved === false) await forgetSaved(STORAGE_KEY).catch(() => undefined);
    return saved !== false;
  });
}

function keepPending(code: HistoryDeviceCode | null): void {
  pending = code;
  if (!isNativeShell()) return;
  void (code ? save(PENDING_KEY, JSON.stringify(code)) : forgetSaved(PENDING_KEY).catch(() => undefined));
}

/** The code that still waits for the person's approval, or null. */
export function pendingHistoryApproval(): HistoryDeviceCode | null {
  return pending && pending.expiresAt > Date.now() ? pending : null;
}

export function cancelHistoryApproval(): void { keepPending(null); }

function readPending(raw: string | null | undefined): HistoryDeviceCode | null {
  try {
    const code = JSON.parse(raw ?? 'null') as HistoryDeviceCode | null;
    return code?.deviceCode && code.intervalSeconds >= 1 && code.expiresAt > Date.now() &&
      safeVerificationUrl(code.verificationUrl, code.userCode) === code.verificationUrl ? code : null;
  } catch { return null; }
}

/** True while secure storage has still not said whether this device has an approval. */
export function historyGrantUnanswered(): boolean { return unanswered; }

/** Bring the phone apps' approval back at launch. main.tsx awaits this before the first render. */
export async function restoreHistoryGrant(fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!isNativeShell() || readGrant()) { unanswered = false; return; }
  const [kept, waiting] = await inTurn(() => Promise.all([readSaved(STORAGE_KEY), readSaved(PENDING_KEY)]));
  unanswered = kept === undefined;
  if (kept) {
    try { storage()?.setItem(STORAGE_KEY, kept); } catch { /* Atlas opens without it, and the person can connect again. */ }
    return;
  }
  pending = readPending(waiting);
  if (!pending) return;
  // The person may have approved it after the phone closed Atlas. The code can be traded only once,
  // so a slow answer is left to arrive: it just stops holding up the launch.
  const asked = askForGrant(pending, fetchImpl).catch(() => undefined);
  await Promise.race([asked, wait(LAUNCH_LIMIT_MS)]);
}

export function historyDraftScope(): string | undefined { return readGrant()?.draftScope; }

export function hasHistoryGrant(): boolean { return readGrant() !== null; }

/** The Memory that was approved, as far as this device knows without asking. */
export function approvedConnection(): MemorySource | null {
  const { approvedMemoryUrl: url, accessToken: token } = readGrant() ?? {};
  return url ? { url, token, historyScope: true } : null;
}

/** Forget this addressed grant only, on this device. Capture sign-in and saved addresses are untouched. */
export function forgetHistoryGrant(expectedMemoryUrl?: string): boolean {
  const stored = readGrant();
  if (!stored) return false;
  if (expectedMemoryUrl && stored.approvedMemoryUrl !== expectedMemoryUrl) return false;
  try {
    storage()?.removeItem(STORAGE_KEY);
    void inTurn(() => forgetSaved(STORAGE_KEY)).catch(() => undefined);
    return !readGrant();
  } catch { return false; }
}

/** False when Companion did not confirm that the approval has ended. */
async function endAtCompanion(refreshToken: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    return (await fetchImpl(`${PORTAL}/api/auth/oauth2/revoke`, {
      method: 'POST', credentials: 'omit', keepalive: true,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken, client_id: HISTORY_CLIENT_ID }),
      signal: AbortSignal.timeout(DISCONNECT_LIMIT_MS),
    })).ok;
  } catch { return false; /* Offline, or Companion took too long. */ }
}

/**
 * Disconnect: have Companion end the approval, then forget it here either way. False when Companion
 * did not confirm that it has ended.
 */
export async function endHistoryGrant(fetchImpl: typeof fetch = fetch): Promise<boolean> {
  // Companion ends an approval by its token, so ask again for one that has not arrived.
  if (unanswered) await restoreHistoryGrant(fetchImpl);
  const token = readGrant()?.refreshToken;
  const ended = token ? await endAtCompanion(token, fetchImpl) : !unanswered;
  if (isNativeShell()) await inTurn(() => forgetSaved(STORAGE_KEY, PENDING_KEY));
  // After secure storage, because a copy may still have been on its way from there.
  pending = null;
  unanswered = false;
  try { storage()?.removeItem(STORAGE_KEY); } catch { /* The next line says so. */ }
  if (readGrant()) throw new Error(`Atlas could not remove the approval from ${thisDevice()}. Try again.`);
  return ended;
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
  } catch { throw cannotKeep(); }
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
  signal?.throwIfAborted();
  const code = {
    deviceCode: doc.device_code, userCode: doc.user_code,
    verificationUrl, intervalSeconds: doc.interval, expiresAt: Date.now() + doc.expires_in * 1000,
  };
  keepPending(code);
  return code;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Approval canceled.', 'AbortError')); return; }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(new DOMException('Approval canceled.', 'AbortError')); };
    signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Ask once whether the code has been approved. The token response never enters a URL. */
async function askForGrant(
  code: HistoryDeviceCode, fetchImpl: typeof fetch, signal?: AbortSignal,
): Promise<'saved' | 'not saved' | 'waiting' | 'slow down' | 'unreachable'> {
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
    return 'unreachable';
  }
  if (res.status >= 500 || res.status === 429) return 'unreachable';
  const doc = await res.json().catch(() => null) as Record<string, unknown> | null;
  // Cancellation also wins if the response was already being decoded.
  signal?.throwIfAborted();
  if (doc?.error === 'authorization_pending') return 'waiting';
  if (doc?.error === 'slow_down') return 'slow down';
  try {
    if (res.ok) {
      const grant = validResponseTokens(doc);
      const earlier = readGrant()?.refreshToken;
      const saved = await writeGrant(grant);
      // The new approval takes the place of the last one, which would stay in the person's list of devices.
      if (earlier) void endAtCompanion(earlier, fetchImpl);
      return saved ? 'saved' : 'not saved';
    }
    if (doc?.error === 'access_denied') throw new Error('Companion approval was declined.');
    if (doc?.error === 'expired_token') throw new Error('Companion approval expired. Please start again.');
    throw new Error(`Companion approval failed (HTTP ${res.status}).`);
  } finally {
    // Whatever the answer, this code is used up.
    keepPending(null);
  }
}

/** Poll only this grant's device code. False when the phone could not save the approval for later launches. */
export async function awaitHistoryGrant(
  code: HistoryDeviceCode,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  onRetry?: (retrying: boolean) => void,
): Promise<boolean> {
  let interval = code.intervalSeconds;
  let failures = 0;
  while (Date.now() < code.expiresAt) {
    // Tabs can be suspended outside Atlas. Check the deadline again after the
    // timer fires, without violating the minimum poll interval on return.
    const delay = interval * 1000 * 2 ** Math.min(failures, 2);
    await wait(Math.min(delay, code.expiresAt - Date.now()), signal);
    if (Date.now() >= code.expiresAt) break;
    signal?.throwIfAborted();
    const answer = await askForGrant(code, fetchImpl, signal);
    if (answer === 'unreachable') {
      // A phone may lose its connection while switching to Portal. Keep
      // the same code and back off, rather than discarding a valid approval.
      failures++;
      onRetry?.(true);
      continue;
    }
    if (failures) { failures = 0; onRetry?.(false); }
    if (answer === 'saved' || answer === 'not saved') return answer === 'saved';
    if (answer === 'slow down') interval += 5;
  }
  keepPending(null);
  throw new Error('Companion approval expired. Please start again.');
}

/**
 * "Duplicate tab" copies the approval, and Companion ends an approval whose refresh token is used
 * twice. So the copies renew one at a time, and one that is behind takes the tokens of another.
 */
let tabs: BroadcastChannel | null = null;

/** `draftScope` is the same in all copies of one approval, and in nothing else. */
const isLater = (grant: StoredGrant | null | undefined, than: { draftScope?: string; expiresAt: number }): grant is StoredGrant =>
  !!grant?.draftScope && grant.draftScope === than.draftScope && grant.expiresAt > than.expiresAt;

function answerOtherTabs(): void {
  if (tabs || isNativeShell() || typeof document === 'undefined' || typeof BroadcastChannel === 'undefined') return;
  tabs = new BroadcastChannel(STORAGE_KEY);
  tabs.addEventListener('message', ({ data }: MessageEvent<{ behind?: StoredGrant }>) => {
    const mine = readGrant();
    if (data.behind && isLater(mine, data.behind)) tabs?.postMessage({ grant: mine });
  });
}

function laterFromAnotherTab({ draftScope, expiresAt }: StoredGrant): Promise<StoredGrant | null> {
  const channel = tabs;
  if (!channel) return Promise.resolve(null);
  return new Promise((resolve) => {
    const hear = ({ data }: MessageEvent<{ grant?: StoredGrant }>) => {
      if (isLater(data.grant, { draftScope, expiresAt })) finish(data.grant);
    };
    const finish = (grant: StoredGrant | null) => {
      clearTimeout(timer);
      channel.removeEventListener('message', hear);
      resolve(grant);
    };
    const timer = setTimeout(() => finish(null), OTHER_TABS_LIMIT_MS);
    channel.addEventListener('message', hear);
    channel.postMessage({ behind: { draftScope, expiresAt } });
  });
}

async function oneTabAtATime<T>(job: () => Promise<T>): Promise<T> {
  return tabs && globalThis.navigator?.locks ? await navigator.locks.request(STORAGE_KEY, job) : job();
}

let refreshing: Promise<StoredGrant> | null = null;

async function refreshGrant(fetchImpl: typeof fetch): Promise<StoredGrant> {
  const kept = readGrant();
  if (!kept) throw new Error('Companion history approval is missing. Connect again.');
  answerOtherTabs();
  if (kept.expiresAt > Date.now() + EXPIRY_MARGIN_MS) return kept;
  if (!refreshing) {
    refreshing = oneTabAtATime(async () => {
      const later = await laterFromAnotherTab(kept);
      if (later && readGrant()?.refreshToken === kept.refreshToken) void writeGrant(later);
      const current = later ?? kept;
      if (current.expiresAt > Date.now() + EXPIRY_MARGIN_MS) return current;
      let res: Response;
      try {
        res = await fetchImpl(`${PORTAL}/api/auth/oauth2/token`, {
          method: 'POST', credentials: 'omit',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'refresh_token', refresh_token: current.refreshToken, client_id: HISTORY_CLIENT_ID,
          }),
        });
        // Companion having a bad moment says nothing about the approval, which still stands.
        if (res.status >= 500 || res.status === 429) throw new Error();
      } catch { throw new Error('Couldn’t renew Companion history approval. Check the connection and try again.'); }
      if (!res.ok) throw new Error('Companion history approval expired. Connect again.');
      const renewed = validResponseTokens(await res.json());
      // A disconnect or a new approval while the network was slow takes
      // precedence over a late refresh. Do not resurrect the old session.
      if (readGrant()?.refreshToken !== current.refreshToken) {
        throw new Error('Your Memory connection changed. Reload Atlas to continue.');
      }
      void writeGrant({ ...renewed, approvedMemoryUrl: current.approvedMemoryUrl, draftScope: current.draftScope });
      return renewed;
    }).finally(() => { refreshing = null; });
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
  const app = doc.apps[0] as { slug?: unknown; url?: unknown; reach?: unknown };
  if (app.reach === 'this-machine') {
    throw new Error('This Memory answers only on the computer it runs on, so Atlas cannot open it. Use “Change connection” to choose another one.');
  }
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
  void writeGrant({ ...current, approvedMemoryUrl: url });
  return { url, token: grant.accessToken, historyScope: true };
}
