import type { MemorySource } from '../memory/client.js';

/** Separate, appliance-addressed read grant. The capture/PKCE token is never used here. */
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
  try { store.setItem(STORAGE_KEY, JSON.stringify({ ...grant, draftScope: grant.draftScope ?? crypto.randomUUID() })); }
  catch { throw new Error('This browser cannot keep the Companion approval in this tab. Enable session storage and try again.'); }
}

export function historyDraftScope(): string | undefined { return readGrant()?.draftScope; }

export function hasHistoryGrant(): boolean { return readGrant() !== null; }

/** Disconnect this addressed grant only. Capture sign-in and saved addresses are untouched. */
export function forgetHistoryGrant(expectedMemoryUrl?: string): boolean {
  const stored = readGrant();
  if (!stored) return false;
  if (expectedMemoryUrl && stored.approvedMemoryUrl !== expectedMemoryUrl) return false;
  storage()?.removeItem(STORAGE_KEY);
  return true;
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

function safeVerificationUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw);
    return url.origin === PORTAL && url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/** Request a user code. No account secret or Memory URL is sent in this step. */
export async function beginHistoryGrant(fetchImpl: typeof fetch = fetch): Promise<HistoryDeviceCode> {
  let res: Response;
  try {
    res = await fetchImpl(`${PORTAL}/api/auth/device/code`, {
      method: 'POST', credentials: 'omit', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_id: HISTORY_CLIENT_ID, scope: 'openid profile email',
        device_name: 'Atlas browser', device_platform: 'Web',
      }),
    });
  } catch { throw new Error('Couldn’t reach Companion approval. Check the connection and try again.'); }
  if (!res.ok) throw new Error(`Companion approval is unavailable (HTTP ${res.status}).`);
  const doc = await res.json() as Record<string, unknown>;
  const verificationUrl = safeVerificationUrl(doc.verification_uri_complete);
  if (typeof doc.device_code !== 'string' || !doc.device_code ||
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
): Promise<void> {
  let interval = code.intervalSeconds;
  while (Date.now() < code.expiresAt) {
    await wait(interval * 1000, signal);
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
      throw new Error('Couldn’t check Companion approval. Check the connection and try again.');
    }
    const doc = await res.json().catch(() => null) as Record<string, unknown> | null;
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
  if (current && current.accessToken === grant.accessToken) writeGrant({ ...current, approvedMemoryUrl: url });
  return { url, token: grant.accessToken, historyScope: true };
}
