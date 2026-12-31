/**
 * How a password sign-in lasts in the phone apps. Memory's login token works for a few minutes, so
 * after a sign-in Memory makes a key for this device, and Atlas trades it for short-lived tokens.
 *
 * The key stays in secure storage. It is read only to be traded or given back, and it is sent only
 * to the Memory that made it, which is why the two are saved as one value.
 */
import { nativePlatform } from '../native/bridge.js';
import { forgetSaved, readSaved, save } from './savedSecrets.js';
import { accountIn } from './tokenAccount.js';

const STORAGE_KEY = 'atlas.memory.key';
/** In localStorage: "<address> <account>" of the key, for a start at which Memory is out of reach. */
const HOLDER_KEY = 'atlas.memory.account.v1';
/** A token that is about to run out could be refused on the way. */
const RENEW_EARLY_MS = 60_000;
const GIVE_BACK_LIMIT_MS = 5000;
const ENDED = 'Your sign-in to this Memory has ended. Sign in again.';

interface DeviceKey { memoryUrl: string; key: string }
interface ShortToken { memoryUrl: string; token: string; renewAt: number }

/** The Memory this device has a key for. */
let keyedUrl: string | undefined;
let current: ShortToken | null = null;
/** Whom this page got its last token for. Their memories are on the map until it loads again, also without the key. */
let last: { memoryUrl: string; account: string } | null = null;
let renewing: Promise<string> | null = null;
/** Counts the keys that this page has saved. */
let saves = 0;

const routes = (memoryUrl: string) => memoryUrl.replace(/\/graphql$/, '');

async function readKey(): Promise<DeviceKey | null | undefined> {
  const raw = await readSaved(STORAGE_KEY);
  if (typeof raw !== 'string') return raw;
  try {
    const saved = JSON.parse(raw) as Partial<DeviceKey> | null;
    if (typeof saved?.memoryUrl === 'string' && saved.memoryUrl && typeof saved.key === 'string' && saved.key) {
      return saved as DeviceKey;
    }
  } catch { /* Not something Atlas saved. */ }
  return null;
}

async function trade({ memoryUrl, key }: DeviceKey): Promise<ShortToken> {
  let res: Response;
  try {
    res = await fetch(`${routes(memoryUrl)}/keys/access-token`, {
      method: 'POST', credentials: 'omit', headers: { 'x-api-key': key },
    });
  } catch {
    throw new Error(`Couldn’t reach Companion Memory at ${routes(memoryUrl)}. Check your connection and that the server is running.`);
  }
  if (res.status === 401 || res.status === 403) throw new Error(ENDED);
  const body = res.ok ? await res.json().catch(() => null) as { token?: unknown; expiresIn?: unknown } | null : null;
  if (typeof body?.token !== 'string' || !body.token || typeof body.expiresIn !== 'number') {
    throw new Error(`Companion Memory could not renew your sign-in (HTTP ${res.status}). Try again in a moment.`);
  }
  return { memoryUrl, token: body.token, renewAt: Date.now() + body.expiresIn * 1000 - RENEW_EARLY_MS };
}

/** Have Memory end a key. False when it did not confirm that. */
async function giveBack({ memoryUrl, key }: DeviceKey): Promise<boolean> {
  try {
    const res = await fetch(`${routes(memoryUrl)}/keys/current`, {
      method: 'DELETE', credentials: 'omit', headers: { 'x-api-key': key },
      signal: AbortSignal.timeout(GIVE_BACK_LIMIT_MS),
    });
    // 401: Memory had already ended it.
    return res.ok || res.status === 401;
  } catch {
    return false;
  }
}

/**
 * Have Memory make a key for this device. Null when it cannot make one that lasts: an older Memory
 * has no such route, and the sign-in then ends with its login token.
 */
export async function createDeviceKey(memoryUrl: string, loginToken: string): Promise<string | null> {
  const keys = `${routes(memoryUrl)}/keys`;
  const authorization = `Bearer ${loginToken}`;
  let made: { id?: unknown; key?: unknown } | null;
  try {
    const res = await fetch(keys, {
      method: 'POST', credentials: 'omit', headers: { authorization, 'content-type': 'application/json' },
      // `sign_in` lets a password change or "Sign out everywhere" in Memory end this key as well.
      body: JSON.stringify({
        name: `Companion Atlas (${nativePlatform() === 'android' ? 'Android' : 'iOS'})`, capability: 'write', sign_in: true,
      }),
    });
    made = res.ok ? await res.json() as typeof made : null;
  } catch {
    return null;
  }
  if (typeof made?.key !== 'string' || !made.key) return null;

  try {
    await trade({ memoryUrl, key: made.key });
    return made.key;
  } catch {
    // Without the trade this key would only sit unused in the person's list.
    if (typeof made.id === 'string') {
      await fetch(`${keys}/${encodeURIComponent(made.id)}`, { method: 'DELETE', credentials: 'omit', headers: { authorization } })
        .catch(() => undefined);
    }
    return null;
  }
}

/**
 * Save the key for later launches, in place of an earlier one. `left` is the Memory that could not
 * be told to end the earlier one.
 */
export async function saveDeviceKey(memoryUrl: string, key: string): Promise<{ saved: boolean; left?: string }> {
  const next = { memoryUrl, key };
  const earlier = await readKey();
  // The new key can be somebody else's, so nothing that Memory still says about the earlier one counts.
  saves += 1;
  stopUsingKey();
  const saved = await save(STORAGE_KEY, JSON.stringify(next)) !== false;
  if (saved) keyedUrl = memoryUrl;
  else await giveBack(next);
  const left = earlier && earlier.key !== key && !await giveBack(earlier) ? earlier.memoryUrl : undefined;
  return { saved, left };
}

/** At launch: the Memory this device has a key for, null without one, undefined while it is not known. */
export async function restoreDeviceKey(): Promise<string | null | undefined> {
  const saved = await readKey();
  keyedUrl = saved?.memoryUrl;
  return saved && saved.memoryUrl;
}

async function renew(url: string): Promise<string> {
  const before = saves;
  const saved = await readKey();
  if (saved === undefined) throw new Error('This device has not opened your saved sign-in yet. Try again in a moment.');
  if (saved?.memoryUrl !== url) throw new Error(ENDED);
  const fresh = await trade(saved);
  // Disconnecting or signing in again while the network was slow wins over a late answer.
  if (keyedUrl !== url || saves !== before) throw new Error('Your Memory connection changed. Reload Atlas to continue.');
  current = fresh;
  last = { memoryUrl: url, account: accountIn(fresh.token) };
  try { localStorage.setItem(HOLDER_KEY, `${url} ${last.account}`); }
  catch { /* No room, so the next start has to wait for Memory. */ }
  return fresh.token;
}

/** Whose key this device has for that Memory. Null until Memory has said so once, undefined without a key. */
export function keyHolder(memoryUrl: string): string | null | undefined {
  const url = memoryUrl.trim().replace(/\/+$/, '');
  if (last?.memoryUrl === url) return last.account;
  if (keyedUrl !== url) return undefined;
  try {
    const noted = localStorage.getItem(HOLDER_KEY);
    return noted?.startsWith(`${url} `) ? noted.slice(url.length + 1) : null;
  } catch {
    return null; // The storage is blocked.
  }
}

/**
 * A token this Memory takes now, or null when this device has no key for it. Pass the token that
 * Memory just refused to get a newer one.
 */
export async function deviceToken(memoryUrl: string, refused?: string): Promise<string | null> {
  const url = keyedUrl;
  if (!url || url !== memoryUrl.trim().replace(/\/+$/, '')) return null;
  if (current?.memoryUrl === url && current.token !== refused && Date.now() < current.renewAt) return current.token;
  renewing ??= renew(url).finally(() => { renewing = null; });
  return renewing;
}

/** Give the key back to the Memory that made it. False when that could not be confirmed. */
export async function revokeDeviceKey(): Promise<boolean> {
  const saved = await readKey();
  return saved ? giveBack(saved) : saved === null && !keyedUrl;
}

function stopUsingKey(): void {
  keyedUrl = undefined;
  current = null;
  try { localStorage.removeItem(HOLDER_KEY); }
  catch { /* The storage is blocked, so there is no note in it. */ }
}

/** Forget the key on this device only. */
export async function forgetDeviceKey(): Promise<void> {
  stopUsingKey();
  await forgetSaved(STORAGE_KEY);
}
