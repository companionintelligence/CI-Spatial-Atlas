/**
 * Sign-in for a connected Companion Memory.
 *
 * The CI-Server GraphQL API accepts an access-token bearer (or an API key),
 * not the refresh/session cookie used by its main web app. A browser keeps the
 * short-lived access token in sessionStorage, scoped to the selected Memory URL,
 * so Atlas can authenticate a same-origin dev proxy without putting a credential
 * in the address bar or in a shareable story URL.
 *
 * The phone apps keep a key of their own in secure storage instead
 * (auth/deviceKey.ts), so the connection lasts. A Memory too old to make one gets
 * its address and login token saved there, and the person is told that this sign-in
 * will run out.
 */

import { isNativeShell } from '../native/bridge.js';
import {
  createDeviceKey, deviceToken, forgetDeviceKey, restoreDeviceKey, revokeDeviceKey, saveDeviceKey,
} from '../auth/deviceKey.js';
import { forgetSaved, readSaved, save } from '../auth/savedSecrets.js';
import type { MemorySource } from './client.js';

const SESSION_KEY = 'atlas.memory.auth';
const KEYCHAIN_URL = 'atlas.memory.url';
const KEYCHAIN_TOKEN = 'atlas.memory.token';

/** The Memory the native shell reconnected to at launch. */
let restoredMemoryUrl: string | undefined;
/** Secure storage had not answered yet when Atlas last asked for the saved sign-in. */
let unanswered = false;

interface TabCredentials {
  accessToken?: string;
  apiKey?: string;
  /** A bearer received from a sign-in rather than a link. */
  signedIn?: boolean;
}
interface StoredMemoryAuth extends TabCredentials {
  memoryUrl: string;
}

function normalizeMemoryUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

function authBase(url: string): string {
  const normalized = normalizeMemoryUrl(url);
  return normalized.endsWith('/graphql') ? normalized.slice(0, -'/graphql'.length) : normalized;
}

function readStoredAuth(): StoredMemoryAuth | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<Record<keyof StoredMemoryAuth, unknown>>;
    const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
    const memoryUrl = text(parsed.memoryUrl);

    return memoryUrl ? { memoryUrl, accessToken: text(parsed.accessToken), apiKey: text(parsed.apiKey), signedIn: parsed.signedIn === true } : null;
  } catch {
    return null;
  }
}

/** Invalidate a transient local view on sign-in or sign-out without giving it any credentials. */
export function unchangedTabAuth() {
  const original = readStoredAuth();
  return () => {
    const next = readStoredAuth();
    return next?.memoryUrl === original?.memoryUrl && next?.accessToken === original?.accessToken &&
      next?.apiKey === original?.apiKey && next?.signedIn === original?.signedIn;
  };
}

/** Return this tab's credentials only when they belong to this exact Memory connection. */
function storedFor(memoryUrl: string): TabCredentials {
  const stored = readStoredAuth();

  return stored?.memoryUrl === normalizeMemoryUrl(memoryUrl) ? stored : {};
}

export const storedMemoryToken = (memoryUrl: string): string | undefined => storedFor(memoryUrl).accessToken;
/** Room history requires a personal sign-in. Link credentials and app keys never count. */
export function signedMemoryToken(memoryUrl: string): string | undefined {
  const auth = storedFor(memoryUrl);
  return auth.signedIn ? auth.accessToken : undefined;
}
export const storedMemoryApiKey = (memoryUrl: string): string | undefined => storedFor(memoryUrl).apiKey;

/** The Memory that this tab or the phone app is signed in to without an approval. */
export function directConnection(): MemorySource | null {
  const { memoryUrl, accessToken: token, apiKey } = readStoredAuth() ?? {};
  const url = memoryUrl ?? nativeMemoryUrl();
  return url ? { url, token, apiKey } : null;
}

/** File credentials for this tab under their Memory. False when the tab cannot keep them. */
export function storeMemoryCredentials(memoryUrl: string, credentials: TabCredentials): boolean {
  try {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify({ memoryUrl: normalizeMemoryUrl(memoryUrl), ...credentials } satisfies StoredMemoryAuth),
    );
    return true;
  } catch {
    // A private browsing policy may deny sessionStorage. The current login still
    // succeeds, but the next reload will ask the user to sign in again.
    return false;
  }
}

export function storeMemoryToken(memoryUrl: string, accessToken: string): void {
  storeMemoryCredentials(memoryUrl, { accessToken, signedIn: true });
}

/** Forget this tab's Companion Memory sign-in. */
export function clearMemoryToken(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage is blocked, so there is no token here to forget.
  }
}

/** Forget only the tab token filed under this Memory address. */
export function clearMemoryTokenForUrl(memoryUrl: string): boolean {
  const stored = readStoredAuth();
  if (!stored || stored.memoryUrl !== normalizeMemoryUrl(memoryUrl)) return false;
  try {
    sessionStorage.removeItem(SESSION_KEY);
    return true;
  } catch {
    return false;
  }
}

async function responseMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string; error?: string };
    const message = body?.message ?? body?.error;

    if (typeof message === 'string' && message.trim()) {
      return message;
    }
  } catch {
    /* keep the local fallback */
  }

  return fallback;
}

export interface MemoryLoginInput {
  memoryUrl: string;
  email: string;
  password: string;
  /** False for a sign-in that serves one task: nothing is kept, and the caller holds the token. */
  persist?: boolean;
}

export interface MemorySignIn {
  accessToken: string;
  /** What the person should know before they go on, when this sign-in will not last. */
  notice?: string;
  /** The Memory of an earlier sign-in that could not be ended there. */
  left?: string;
}

/** Sign in to CI-Server, and keep the sign-in for this browser tab or for the phone app. */
export async function signInToMemory({ memoryUrl, email, password, persist = true }: MemoryLoginInput): Promise<MemorySignIn> {
  const base = authBase(memoryUrl);
  let csrf: Response;

  try {
    csrf = await fetch(`${base}/authenticate/csrf`, {
      method: 'GET',
      credentials: 'include',
    });
  } catch {
    throw new Error(`Couldn’t reach Companion Memory at ${base}. Check that the server is running.`);
  }

  if (!csrf.ok) {
    throw new Error(await responseMessage(csrf, `Couldn’t prepare sign-in (${csrf.status}).`));
  }

  let csrfBody: { csrfToken?: string };

  try {
    csrfBody = (await csrf.json()) as { csrfToken?: string };
  } catch {
    throw new Error('Companion Memory returned an invalid sign-in response.');
  }

  if (!csrfBody.csrfToken) {
    throw new Error('Companion Memory did not return a sign-in token.');
  }

  let login: Response;

  try {
    login = await fetch(`${base}/authenticate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-CSRF-Token': csrfBody.csrfToken,
      },
      credentials: 'include',
      body: JSON.stringify({ username: email, password }),
    });
  } catch {
    throw new Error(`Couldn’t reach Companion Memory at ${base}. Check that the server is running.`);
  }

  if (!login.ok) {
    const message = await responseMessage(login, `Sign-in failed (${login.status}).`);
    throw new Error(login.status === 401 ? 'Invalid email or password.' : message);
  }

  let body: { accessToken?: string };

  try {
    body = (await login.json()) as { accessToken?: string };
  } catch {
    throw new Error('Companion Memory returned an invalid sign-in response.');
  }

  if (!body.accessToken) {
    throw new Error('Companion Memory did not return a session.');
  }

  const { accessToken } = body;
  if (!persist) return { accessToken };

  const kept = storeMemoryCredentials(memoryUrl, { accessToken, signedIn: true });
  if (isNativeShell()) return { accessToken, ...await keepNativeConnection(memoryUrl, accessToken) };
  return {
    accessToken,
    notice: kept ? undefined
      : 'You are signed in, but this browser did not let Atlas keep that. Allow storage for this site, then sign in again.',
  };
}

export interface MemoryDeleteInput {
  memoryUrl: string;
  /** The token from this person's sign-in, passed in so storage is not needed. */
  accessToken: string;
  confirmEmail: string;
  /** Who takes over, when this person is the only administrator of a Memory that others use. */
  successorEmail?: string;
}

/** Memory keeps its only administrator until the person names who takes over. */
export class SuccessorNeeded extends Error {}

const SUCCESSOR_ANSWERS = new Map([
  ['SUCCESSOR_REQUIRED', 'You are the only administrator, and other people use this Memory. Enter the email address of the person who should take over.'],
  ['SUCCESSOR_NOT_FOUND', 'No other account on this Memory uses that email address. Check it and try again.'],
]);

/**
 * Delete the signed-in Companion Memory account: `DELETE /account`, the route
 * behind Settings > Account on the web. The account ends at once and its data is
 * purged after the server's grace period. The email is typed again, not the
 * password, so every sign-in method can delete.
 */
export async function deleteMemoryAccount(
  { memoryUrl, accessToken, confirmEmail, successorEmail }: MemoryDeleteInput,
): Promise<void> {
  const base = authBase(memoryUrl);
  // A Memory behind a Hub is reached with this device's own token. The deletion goes by the login.
  const own = await deviceToken(memoryUrl).catch(() => null);
  let res: Response;

  try {
    res = await fetch(`${base}/account`, {
      method: 'DELETE',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
        ...(own ? { 'x-api-key': own } : {}),
      },
      body: JSON.stringify({ confirmEmail, ...(successorEmail ? { successorEmail } : {}) }),
    });
  } catch {
    throw new Error(`Couldn’t reach Companion Memory at ${base}. Check that the server is running.`);
  }

  if (res.status === 401) {
    if (storedMemoryToken(memoryUrl) === accessToken) await forgetMemoryConnection().catch(() => undefined);
    throw new Error('Your sign-in has expired. Sign in again, then delete the account.');
  }

  if (!res.ok) {
    const message = await responseMessage(res, `Couldn’t delete the account (${res.status}).`);
    const successor = SUCCESSOR_ANSWERS.get(message);
    throw successor ? new SuccessorNeeded(successor) : new Error(message);
  }

  // 204: the account has ended, so nothing here may keep its sign-in. A device that cannot drop
  // its copy does not undo that, and Disconnect says so when it is asked to.
  await endMemoryConnection().catch(() => undefined);
}

/** True when a load failure is an authentication problem with the live source. */
export function isMemoryAuthError(error: string | null): boolean {
  return /\b(?:401|403)\b|unauthori[sz]ed|sign in/i.test(error ?? '');
}

/** The Memory the native shell reconnected to at launch, if it has one. */
export function nativeMemoryUrl(): string | undefined {
  return restoredMemoryUrl;
}

/** True while secure storage has still not said whether this device has a saved sign-in. */
export function nativeConnectionUnanswered(): boolean {
  return unanswered;
}

/**
 * Reconnect the native shell to the Memory it last signed in to. main.tsx awaits
 * this before the first render, so the viewer starts on the saved connection rather
 * than the bundled demo.
 */
export async function restoreNativeMemoryConnection(): Promise<void> {
  if (!isNativeShell()) return;

  const [keyed, memoryUrl, accessToken] = await Promise.all([
    restoreDeviceKey(), readSaved(KEYCHAIN_URL), readSaved(KEYCHAIN_TOKEN),
  ]);
  unanswered = !keyed && [keyed, memoryUrl, accessToken].includes(undefined);

  if (!keyed && memoryUrl && accessToken) storeMemoryToken(memoryUrl, accessToken);
  // A sign-in that this device could not save lasts until the app closes, in its tab storage.
  restoredMemoryUrl = keyed || readStoredAuth()?.memoryUrl;
}

/** Forget the saved sign-in on this device. Memory hears nothing of it: see endMemoryConnection. */
export async function forgetMemoryConnection(): Promise<void> {
  try {
    await Promise.all([forgetDeviceKey(), forgetSaved(KEYCHAIN_URL, KEYCHAIN_TOKEN)]);
    unanswered = false;
  } finally {
    // After secure storage, because a sign-in may still have been on its way from there.
    restoredMemoryUrl = undefined;
    clearMemoryToken();
  }
}

/**
 * Disconnect: give this device's key back to the Memory that made it, then forget the sign-in
 * here either way. False when Memory did not confirm that the key has ended.
 */
export async function endMemoryConnection(): Promise<boolean> {
  const ended = await revokeDeviceKey();
  await forgetMemoryConnection();
  return ended;
}

/** Why a typed server address cannot be used, or null when it can. */
export function connectionUrlError(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Enter the address of your Companion Memory server.';

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return 'Start the address with https://, for example https://memory.example.com.';
  }

  if (url.protocol !== 'https:') return 'Use an https:// address. The app only connects over HTTPS.';
  if (url.username || url.password || url.search || url.hash) {
    return 'Enter the server address alone, without a token or query string.';
  }
  return null;
}

/** Save a phone's sign-in in place of the last one. */
async function keepNativeConnection(memoryUrl: string, accessToken: string): Promise<Pick<MemorySignIn, 'notice' | 'left'>> {
  const url = normalizeMemoryUrl(memoryUrl);
  const key = await createDeviceKey(url, accessToken);
  // Either way an earlier key ends here.
  const { saved, left } = key ? await saveDeviceKey(url, key)
    : { saved: false, left: await revokeDeviceKey() ? undefined : nativeMemoryUrl() };

  if (saved) {
    // The key signs in from here on. The login token would only run out.
    clearMemoryToken();
    await forgetSaved(KEYCHAIN_URL, KEYCHAIN_TOKEN).catch(() => undefined);
    return { left };
  }

  // Without a key for this sign-in, an earlier one must not come back at the next launch.
  await forgetDeviceKey().catch(() => undefined);

  if (!key) {
    const kept = await Promise.all([save(KEYCHAIN_URL, url), save(KEYCHAIN_TOKEN, accessToken)]);
    if (!kept.includes(false)) {
      return { left, notice: 'You are signed in, but this Memory will ask you to sign in again in a few minutes. Updating Companion Memory lets Atlas stay signed in.' };
    }
  }

  await forgetSaved(KEYCHAIN_URL, KEYCHAIN_TOKEN).catch(() => undefined);
  return { left, notice: 'You are signed in, but this device could not save the connection. You will need to sign in again next time.' };
}
