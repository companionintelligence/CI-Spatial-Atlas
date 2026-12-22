/**
 * Asking the Portal for an ML-DSA-65 sign-in token (Companion Hub ADR 004, decision 6).
 *
 * The viewer reads the Memory's `GET /api/health` before it redeems the code. When
 * `portalTokenAlgs` lists ML-DSA-65 it sends `ci_token_alg=ML-DSA-65` to the Atlas exchange;
 * anything else (no field, not an array, a failed or slow read) sends nothing. A Memory that
 * refuses an ML-DSA-65 token with 401 is remembered as Ed25519-only for 24 hours. Atlas keeps no
 * refresh token for this sign-in, so the fallback is the next sign-in, and nothing retries.
 */
import { LOCATED_HISTORY_QUERY } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { finishPortalSignIn } from '../src/auth/portalReturn.js';
import {
  ED25519_ONLY_MS,
  isEd25519Only,
  memoryListsMlDsa,
  noteRefusedToken,
  tokenAlg,
  tokenAlgFor,
} from '../src/auth/tokenAlg.js';
import { memoryGraphQL } from '../src/memory/client.js';

const OIDC = {
  VITE_OIDC_ISSUER: 'https://hub.ci.localhost/api/auth',
  VITE_OIDC_CLIENT_ID: 'companion-atlas',
  VITE_OIDC_REDIRECT_URI: 'https://atlas.example/',
  VITE_MEMORY_URL: 'https://memory.example.com',
};
const MEMORY = 'https://memory.example.com';
const HEALTH = `${MEMORY}/api/health`;

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const jwt = (alg: string) => `${b64({ alg, kid: 'k' })}.${b64({ sub: 'u' })}.c2ln`;
const ML_DSA_TOKEN = jwt('ML-DSA-65');
const ED_TOKEN = jwt('EdDSA');

function installStorage(name: 'sessionStorage' | 'localStorage'): Map<string, string> {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, name, {
    configurable: true,
    value: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  });
  return store;
}

const json = (body: unknown, status = 200) =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) }) as Response;

/** A network where the Memory's health answers `health`, and the Atlas exchange returns a token. */
function network(health: () => Promise<Response>) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === HEALTH) return health();
    if (url.endsWith('/oidc/token')) return json({ access_token: 'token', token_type: 'Bearer' });
    throw new Error(`unexpected ${url}`);
  });
}

/** The JSON body the viewer sent to the Atlas exchange. */
function exchangeBody(spy: ReturnType<typeof network>): Record<string, unknown> {
  const call = spy.mock.calls.find(([url]) => url.endsWith('/oidc/token'));
  return JSON.parse(String(call![1]!.body)) as Record<string, unknown>;
}

let session: Map<string, string>;
let local: Map<string, string>;
let codeN = 0;

/** Run one Portal return for MEMORY, as `startPortalSignIn` would have set it up. */
async function signIn(): Promise<void> {
  session.set('atlas.pkce.verifier', 'v'.repeat(43));
  session.set('atlas.pkce.state', 'st');
  session.set('atlas.oidc.memory', MEMORY);
  await finishPortalSignIn(OIDC, `https://atlas.example/?code=c${++codeN}&state=st`);
}

beforeEach(() => {
  session = installStorage('sessionStorage');
  local = installStorage('localStorage');
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'sessionStorage');
  Reflect.deleteProperty(globalThis, 'localStorage');
});

describe('the code exchange asks for ML-DSA-65 only when the Memory lists it', () => {
  it('sends ci_token_alg=ML-DSA-65 when health lists ML-DSA-65', async () => {
    const spy = network(async () => json({ status: 'ok', portalTokenAlgs: ['EdDSA', 'ML-DSA-65'] }));
    vi.stubGlobal('fetch', spy);

    await signIn();

    expect(spy.mock.calls[0]![0]).toBe(HEALTH);
    expect(exchangeBody(spy).ci_token_alg).toBe('ML-DSA-65');
  });

  it.each([
    ['the field is missing (an older Memory)', async () => json({ status: 'ok' })],
    ['the field only lists EdDSA', async () => json({ portalTokenAlgs: ['EdDSA'] })],
    ['the field is not an array', async () => json({ portalTokenAlgs: 'ML-DSA-65' })],
    ['health answers 404', async () => json({}, 404)],
    ['health is not JSON', async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('x'); } }) as unknown as Response],
    ['health cannot be reached', async () => { throw new TypeError('Failed to fetch'); }],
  ])('sends no parameter when %s, and the sign-in still completes', async (_label, health) => {
    const spy = network(health);
    vi.stubGlobal('fetch', spy);

    await signIn();

    expect(exchangeBody(spy)).not.toHaveProperty('ci_token_alg');
    expect(session.get('atlas.memory.auth')).toContain('token');
  });

  it('sends no parameter when health does not answer within the timeout, and does not wait longer', async () => {
    vi.useFakeTimers();
    const spy = network(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', spy);

    const done = signIn();
    await vi.advanceTimersByTimeAsync(3000);
    await done;

    expect(exchangeBody(spy)).not.toHaveProperty('ci_token_alg');
  });

  it('aborts the health read when it times out', async () => {
    let signal: AbortSignal | undefined;
    const slow = vi.fn((_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      return new Promise<Response>(() => {});
    });

    await expect(memoryListsMlDsa(MEMORY, slow as unknown as typeof fetch, 10)).resolves.toBe(false);
    expect(signal?.aborted).toBe(true);
  });
});

describe('a 401 on an ML-DSA-65 token makes the next sign-in ask for Ed25519, for 24 hours', () => {
  it('remembers the Memory as Ed25519-only, without retrying the request', async () => {
    const spy = vi.fn(async () => json({ message: 'Unauthorized' }, 401));
    vi.stubGlobal('fetch', spy);

    await expect(memoryGraphQL({ url: `${MEMORY}/api/graphql`, token: ML_DSA_TOKEN }, 'query { x }', {})).rejects.toThrow(
      /401/,
    );

    expect(spy).toHaveBeenCalledTimes(1);
    expect(isEd25519Only(MEMORY)).toBe(true);
  });

  it('then signs in without reading health or sending the parameter', async () => {
    noteRefusedToken(MEMORY, ML_DSA_TOKEN);
    const spy = network(async () => json({ portalTokenAlgs: ['EdDSA', 'ML-DSA-65'] }));
    vi.stubGlobal('fetch', spy);

    await signIn();

    expect(spy.mock.calls.some(([url]) => url === HEALTH)).toBe(false);
    expect(exchangeBody(spy)).not.toHaveProperty('ci_token_alg');
  });

  it('asks again after 24 hours', async () => {
    const t0 = Date.UTC(2026, 11, 18);
    noteRefusedToken(MEMORY, ML_DSA_TOKEN, t0);
    const health = vi.fn(async () => json({ portalTokenAlgs: ['EdDSA', 'ML-DSA-65'] }));

    await expect(tokenAlgFor(MEMORY, health as unknown as typeof fetch, t0 + ED25519_ONLY_MS - 1)).resolves.toBeUndefined();
    expect(health).not.toHaveBeenCalled();
    await expect(tokenAlgFor(MEMORY, health as unknown as typeof fetch, t0 + ED25519_ONLY_MS)).resolves.toBe('ML-DSA-65');
    expect(health).toHaveBeenCalledTimes(1);
  });

  it('keeps the mark in localStorage, keyed by the Memory origin, so it outlives the tab', () => {
    noteRefusedToken(`${MEMORY}/`, ML_DSA_TOKEN);

    expect(Object.keys(JSON.parse(local.get('atlas.memory.ed25519Only.v1')!))).toEqual([MEMORY]);
    expect(isEd25519Only('https://other.example.com')).toBe(false);
  });

  it('marks nothing for an Ed25519 token, a token that is not a JWT, or the history grant', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 401)));

    await expect(memoryGraphQL({ url: MEMORY, token: ED_TOKEN }, 'query { x }', {})).rejects.toThrow();
    await expect(memoryGraphQL({ url: MEMORY, token: 'opaque' }, 'query { x }', {})).rejects.toThrow();
    await expect(
      memoryGraphQL({ url: MEMORY, token: ML_DSA_TOKEN, historyScope: true }, LOCATED_HISTORY_QUERY, {}),
    ).rejects.toThrow();
    expect(isEd25519Only(MEMORY)).toBe(false);
    expect(local.size).toBe(0);
  });

  it('reads the alg from a JWT header and nothing else', () => {
    expect(tokenAlg(ML_DSA_TOKEN)).toBe('ML-DSA-65');
    expect(tokenAlg(ED_TOKEN)).toBe('EdDSA');
    expect(tokenAlg('opaque')).toBeNull();
    expect(tokenAlg(undefined)).toBeNull();
    expect(tokenAlg('!!.e30.x')).toBeNull();
  });
});
