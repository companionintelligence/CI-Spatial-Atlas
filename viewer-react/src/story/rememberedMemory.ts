/**
 * Remember only a Memory address the person entered in Atlas. An installed PWA
 * restarts at `/`, so the `?memory=` used for the current tab is not enough.
 * Tokens stay in sessionStorage (or the native Keychain), never here.
 */
const KEY = 'atlas.memory.address.v1';

export interface AddressStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStorage(): AddressStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** A web base address without embedded credentials, query data, or a fragment. */
export function memoryAddress(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048) return null;
  try {
    const url = new URL(raw.trim());
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') ||
      url.username || url.password || url.search || url.hash) return null;
    return url.href;
  } catch {
    return null;
  }
}

export function rememberedMemoryUrl(storage: AddressStorage | null = browserStorage()): string | null {
  try {
    return memoryAddress(storage?.getItem(KEY));
  } catch {
    return null;
  }
}

export function rememberMemoryUrl(raw: string, storage: AddressStorage | null = browserStorage()): boolean {
  const url = memoryAddress(raw);
  if (!url || !storage) return false;
  try {
    storage.setItem(KEY, url);
    return true;
  } catch {
    return false;
  }
}

export function forgetMemoryUrl(storage: AddressStorage | null = browserStorage()): boolean {
  try {
    storage?.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

export interface BrowserMemoryChoice {
  url: string | null;
  source: 'address-bar' | 'build' | 'saved' | null;
}

/** Explicit story and Memory links outrank a PWA's remembered address. */
export function selectedBrowserMemory(
  search: string,
  buildUrl: string | undefined,
  allowBrowserMemory: boolean,
  rememberedUrl: string | null,
): BrowserMemoryChoice {
  const params = new URLSearchParams(search);
  if (params.get('story')?.trim()) return { url: null, source: null };
  const addressBarUrl = allowBrowserMemory ? params.get('memory') : null;
  if (addressBarUrl) return { url: addressBarUrl, source: 'address-bar' };
  if (buildUrl) return { url: buildUrl, source: 'build' };
  if (allowBrowserMemory && rememberedUrl) return { url: rememberedUrl, source: 'saved' };
  return { url: null, source: null };
}

// Remember a typed server across launches only once it has served a real
// response. A typo, failed login or unreachable host must never replace the
// current address, and following a shared ?memory= link is not consent.
const PENDING_KEY = KEY + '.pending';
function tabStorage(): AddressStorage | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; }
  catch { return null; }
}
export function pendingMemoryUrl(address: string | null, tab = tabStorage()): void {
  try {
    const safe = memoryAddress(address);
    if (safe) tab?.setItem(PENDING_KEY, safe);
    else tab?.removeItem(PENDING_KEY);
  } catch { /* Tab storage is optional for direct connections. */ }
}

export function confirmMemoryUrl(address: string, tab = tabStorage(), local = browserStorage()): void {
  try {
    const pending = tab?.getItem(PENDING_KEY);
    if (!pending) return;
    tab?.removeItem(PENDING_KEY);
    if (pending === memoryAddress(address)) rememberMemoryUrl(pending, local);
  } catch { /* Reading works even if a browser blocks persistence. */ }
}
