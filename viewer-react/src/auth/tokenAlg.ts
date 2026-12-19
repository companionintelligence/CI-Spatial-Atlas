/**
 * Whether to ask the Portal for a post-quantum (ML-DSA-65) sign-in token, for one Memory.
 *
 * Companion Hub ADR 004, decision 6: a capture client sends `ci_token_alg=ML-DSA-65` on the
 * token request only when everything that checks its token accepts ML-DSA-65. Two things check
 * the `companion-atlas` token: the Atlas server, which accepts it from this release on and drops
 * the parameter where it does not (`server/src/oidc-exchange.ts`), and the Memory, which says so
 * in `GET /api/health` (`portalTokenAlgs`). A Memory in a Hub sits behind the Hub's gateway,
 * which checks the token too and which the health answer cannot speak for. So when the Memory
 * refuses an ML-DSA-65 token with 401, Atlas remembers that Memory as Ed25519-only for 24 hours.
 *
 * Atlas keeps no refresh token for this sign-in (`portalReturn.ts` files only the access token),
 * so the fallback is the next sign-in, not a refresh: it asks for no algorithm, and the Portal
 * signs Ed25519 as before. Nothing here retries a request, so nothing can loop.
 *
 * Every failure here means "ask for nothing": a health read that fails, times out, or answers
 * without the field must never stop a sign-in.
 */

export const ML_DSA_65 = 'ML-DSA-65';

/** How long a refusal keeps a Memory on Ed25519 before Atlas asks again. */
export const ED25519_ONLY_MS = 24 * 60 * 60 * 1000;

/** How long the health read may take before the sign-in goes on without it. */
export const HEALTH_TIMEOUT_MS = 3000;

/** Memory origin → time (ms) until which it is treated as Ed25519-only. */
const ED25519_ONLY_KEY = 'atlas.memory.ed25519Only.v1';

interface Storage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function key(memoryOrigin: string): string {
  return memoryOrigin.trim().replace(/\/+$/, '');
}

function readMarks(storage: Storage | null): Record<string, number> {
  try {
    const value: unknown = JSON.parse(storage?.getItem(ED25519_ONLY_KEY) ?? 'null');
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/** True while a refusal from this Memory is less than 24 hours old. */
export function isEd25519Only(memoryOrigin: string, now = Date.now(), storage = browserStorage()): boolean {
  const until = readMarks(storage)[key(memoryOrigin)];
  return typeof until === 'number' && until > now;
}

/** Remember this Memory as Ed25519-only for 24 hours. Expired entries are dropped on the way. */
export function rememberEd25519Only(memoryOrigin: string, now = Date.now(), storage = browserStorage()): void {
  const marks = Object.fromEntries(Object.entries(readMarks(storage)).filter(([, until]) => typeof until === 'number' && until > now));
  marks[key(memoryOrigin)] = now + ED25519_ONLY_MS;
  try {
    storage?.setItem(ED25519_ONLY_KEY, JSON.stringify(marks));
  } catch {
    // Storage is blocked: the next sign-in asks again, and the Memory refuses again.
  }
}

/** The `alg` in a JWT's header, or null when the token is not a readable JWT. */
export function tokenAlg(token: string | undefined): string | null {
  const segment = token?.split('.')[0];
  if (!segment || token!.split('.').length !== 3) return null;
  try {
    const json = atob(segment.replace(/-/g, '+').replace(/_/g, '/'));
    const header: unknown = JSON.parse(json);
    const alg = header && typeof header === 'object' ? (header as { alg?: unknown }).alg : undefined;
    return typeof alg === 'string' ? alg : null;
  } catch {
    return null;
  }
}

/**
 * Called when the Memory answered 401. If the refused token was ML-DSA-65, remember the Memory
 * as Ed25519-only, so the next sign-in asks for no algorithm. Returns true when it did.
 */
export function noteRefusedToken(memoryOrigin: string, token: string | undefined, now = Date.now(), storage = browserStorage()): boolean {
  if (tokenAlg(token) !== ML_DSA_65) return false;
  rememberEd25519Only(memoryOrigin, now, storage);
  return true;
}

/** True when the Memory's health answer lists ML-DSA-65. False on any failure or timeout. */
export async function memoryListsMlDsa(
  memoryOrigin: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  timeoutMs = HEALTH_TIMEOUT_MS,
): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<false>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(false);
    }, timeoutMs);
  });
  const read = (async () => {
    try {
      const res = await fetchImpl(`${key(memoryOrigin)}/api/health`, {
        method: 'GET',
        credentials: 'omit',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res.ok) return false;
      const body = (await res.json()) as { portalTokenAlgs?: unknown } | null;
      return Array.isArray(body?.portalTokenAlgs) && body.portalTokenAlgs.includes(ML_DSA_65);
    } catch {
      return false;
    }
  })();
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The `ci_token_alg` to send on the code exchange for a sign-in to this Memory: `ML-DSA-65`
 * when its health lists it and it has not refused one in the last 24 hours, else nothing.
 */
export async function tokenAlgFor(
  memoryOrigin: string,
  fetchImpl?: typeof fetch,
  now = Date.now(),
  storage = browserStorage(),
): Promise<typeof ML_DSA_65 | undefined> {
  if (isEd25519Only(memoryOrigin, now, storage)) return undefined;
  return (await memoryListsMlDsa(memoryOrigin, fetchImpl)) ? ML_DSA_65 : undefined;
}
