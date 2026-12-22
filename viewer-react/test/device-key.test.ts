/**
 * The phone apps' own key: how a password sign-in lasts, how it is renewed, and how it ends.
 *
 * The Memory here answers the way Companion Memory does: `POST /keys` for a signed-in person,
 * `POST /keys/access-token` and `DELETE /keys/current` for the key itself, `DELETE /keys/:id` for a
 * signed-in person, and a refused GraphQL call that is still HTTP 200.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  endMemoryConnection, forgetMemoryConnection, nativeConnectionUnanswered, nativeMemoryUrl, restoreNativeMemoryConnection,
  signInToMemory, storedMemoryToken,
} from '../src/memory/auth.js';
import { memoryGraphQL } from '../src/memory/client.js';

const MEMORY = 'https://memory.example.com/api';

class TabStorage {
  values = new Map<string, string>();
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}

/** A phone's secure storage, which can be slow, full or stuck. */
class Phone {
  saved = new Map<string, string>();
  refuses = '';
  answers: Promise<void> = Promise.resolve();

  plugin = {
    get: async ({ key }: { key: string }) => {
      await this.answers;
      const value = this.saved.get(key);
      if (value === undefined) throw new Error('Item with given key does not exist');
      return { value };
    },
    set: async ({ key, value }: { key: string; value: string }) => {
      if (this.refuses === key) throw new Error('No room');
      this.saved.set(key, value);
      return { value: true };
    },
    remove: async ({ key }: { key: string }) => { this.saved.delete(key); return { value: true }; },
  };
}

interface Call { method: string; url: string; headers: Record<string, string>; body: string }

/** One Memory, or several behind one `fetch`. */
class Memory {
  keys = new Map<string, string>();
  tokens = new Set<string>();
  calls: Call[] = [];
  down = false;
  /** A Memory from before sign-in keys has neither the trade nor `keys/current`. */
  old = false;
  /** Fails to end a key. */
  keeps = false;
  refusesLikeGraphQL = false;
  private made = 0;

  at = (path: string) => this.calls.filter((call) => new URL(call.url).pathname === path);

  fetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const method = init.method ?? 'GET';
    const headers = init.headers as Record<string, string> ?? {};
    this.calls.push({ method, url, headers, body: String(init.body ?? '') });
    if (this.down) throw new TypeError('Failed to fetch');

    const path = new URL(url).pathname;
    const key = headers['x-api-key'];
    const answer = (body: unknown, status = 200) => Response.json(body, { status });
    if (path === '/api/authenticate/csrf') return answer({ csrfToken: 'csrf-1' });
    if (path === '/api/authenticate') return answer({ accessToken: 'login-token' });
    if (path === '/api/keys' && method === 'POST') {
      if (headers.authorization !== 'Bearer login-token') return answer({}, 401);
      const made = { id: `id-${++this.made}`, key: `device-key-${this.made}` };
      this.keys.set(made.key, made.id);
      return answer(made, 201);
    }
    if (path === '/api/keys/access-token' && !this.old) {
      if (!this.keys.has(key!)) return answer({}, 401);
      const token = `token-${this.tokens.size + 1}`;
      this.tokens.add(token);
      return answer({ token, expiresIn: 300 });
    }
    if (path === '/api/keys/current' && this.keeps) return answer({}, 503);
    if (path === '/api/keys/current' && !this.old) {
      return this.keys.delete(key!) ? new Response(null, { status: 204 }) : answer({}, 401);
    }
    if (path.startsWith('/api/keys/id-') && method === 'DELETE') {
      const id = path.split('/').at(-1);
      for (const [value, owner] of this.keys) if (owner === id) this.keys.delete(value);
      return new Response(null, { status: 204 });
    }
    if (path === '/api/graphql') {
      if (this.tokens.has(key!)) return answer({ data: { viewer: 'me' } });
      return this.refusesLikeGraphQL
        ? answer({ errors: [{ message: 'Unauthorized', extensions: { code: 'UNAUTHENTICATED' } }] })
        : answer({ message: 'Unauthorized' }, 401);
    }
    return answer({ message: 'Not found' }, 404);
  };
}

let phone: Phone;
let memory: Memory;

const signIn = () => signInToMemory({ memoryUrl: MEMORY, email: 'reader@example.com', password: 'not-stored' });
const ask = () => memoryGraphQL({ url: MEMORY }, 'query Viewer { viewer }', {});
/** Closing the app ends its tab storage and its memory. The secure storage stays. */
const relaunch = async () => {
  vi.stubGlobal('sessionStorage', new TabStorage());
  await restoreNativeMemoryConnection();
};

beforeEach(() => {
  phone = new Phone();
  memory = new Memory();
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { SecureStoragePlugin: phone.plugin },
  });
  vi.stubGlobal('sessionStorage', new TabStorage());
  vi.stubGlobal('fetch', vi.fn(memory.fetch));
});

afterEach(async () => {
  vi.useRealTimers();
  await forgetMemoryConnection();
  vi.unstubAllGlobals();
});

describe('a password sign-in in the phone apps', () => {
  it('lasts, with a key that Memory lists and can end', async () => {
    expect((await signIn()).notice).toBeUndefined();

    expect(JSON.parse(memory.at('/api/keys')[0]!.body)).toEqual({
      name: 'Companion Atlas (Android)', capability: 'write', sign_in: true,
    });
    await relaunch();
    expect(nativeMemoryUrl()).toBe(MEMORY);
    await expect(ask()).resolves.toEqual({ viewer: 'me' });
  });

  it('keeps the key and the password out of tab storage and out of every request but its own', async () => {
    await signIn();
    await relaunch();
    await ask();

    expect([...(sessionStorage as unknown as TabStorage).values.values()].join()).toBe('');
    expect([...phone.saved.keys()]).toEqual(['atlas.memory.key']);
    expect([...phone.saved.values()].join()).not.toMatch(/not-stored|login-token/);
    const withKey = memory.calls.filter((call) => JSON.stringify(call).includes('device-key-1'));
    expect(new Set(withKey.map((call) => call.url))).toEqual(new Set([`${MEMORY}/keys/access-token`]));
    // A Hub lets the app's requests through by this header, and takes no bearer from an app.
    expect(memory.at('/api/graphql')[0]!.headers).toMatchObject({ 'x-api-key': expect.stringMatching(/^token-/) });
    expect(memory.at('/api/graphql')[0]!.headers).not.toHaveProperty('authorization');
  });

  it('renews its token before that runs out, and once for requests made together', async () => {
    vi.useFakeTimers();
    await signIn();
    await Promise.all([ask(), ask(), ask()]);
    const before = memory.at('/api/keys/access-token').length;
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await ask();
    expect(memory.at('/api/keys/access-token')).toHaveLength(before);
    await vi.advanceTimersByTimeAsync(60_000);
    await Promise.all([ask(), ask(), ask()]);
    expect(memory.at('/api/keys/access-token')).toHaveLength(before + 1);
  });

  it.each([['HTTP 401', false], ['a GraphQL refusal', true]])('gets a new token after %s, once', async (_name, graphQL) => {
    memory.refusesLikeGraphQL = graphQL;
    await signIn();
    await ask();
    memory.tokens.clear();
    await expect(ask()).resolves.toEqual({ viewer: 'me' });

    // A Memory that refuses the new token as well is not asked again and again.
    const refusing = vi.fn(memory.fetch);
    memory.tokens.has = () => false;
    vi.stubGlobal('fetch', refusing);
    await expect(ask()).rejects.toThrow();
    expect(refusing.mock.calls.filter(([url]) => String(url).endsWith('/graphql'))).toHaveLength(2);
  });

  it('says when Memory has ended the key, and never shows the key', async () => {
    await signIn();
    await relaunch();
    memory.keys.clear();
    const error = await ask().catch((e: Error) => e);
    expect(String(error)).toMatch(/has ended\. Sign in again/);
    expect(String(error)).not.toContain('device-key');
  });

  it('sends the key to no other Memory', async () => {
    await signIn();
    memory.calls = [];
    await memoryGraphQL({ url: 'https://other.example.com/api' }, 'query Viewer { viewer }', {}).catch(() => undefined);
    expect(memory.calls.map((call) => new URL(call.url).host)).toEqual(['other.example.com']);
    expect(JSON.stringify(memory.calls)).not.toMatch(/device-key|token-/);
  });

  it('gives back the key of an earlier sign-in', async () => {
    await signIn();
    expect((await signIn()).left).toBeUndefined();
    expect([...memory.keys.keys()]).toEqual(['device-key-2']);
  });

  it('names the Memory that did not take back the key of an earlier sign-in', async () => {
    await signIn();
    memory.keeps = true;
    const { left, notice } = await signIn();
    expect([left, notice]).toEqual([MEMORY, undefined]);
    phone.refuses = 'atlas.memory.key';
    await expect(signIn()).resolves.toMatchObject({ notice: expect.stringMatching(/could not save/), left: MEMORY });
  });
});

describe('a Memory or a phone that cannot keep the sign-in', () => {
  it('falls back to the login token of an older Memory, and says that it will run out', async () => {
    memory.old = true;
    expect((await signIn()).notice).toMatch(/sign in again in a few minutes/);
    // The key that could not be traded is not left in the person's list.
    expect(memory.keys.size).toBe(0);
    await relaunch();
    expect(nativeMemoryUrl()).toBe(MEMORY);
    expect(storedMemoryToken(MEMORY)).toBe('login-token');
  });

  it('gives the key back when the phone refuses to save it, and says so', async () => {
    phone.refuses = 'atlas.memory.key';
    expect((await signIn()).notice).toMatch(/could not save the connection/);
    expect(memory.keys.size).toBe(0);
    expect(phone.saved.size).toBe(0);
    // It still works until Atlas closes.
    expect(storedMemoryToken(MEMORY)).toBe('login-token');
    await relaunch();
    expect(nativeMemoryUrl()).toBeUndefined();
  });

  it('tells a phone that has not answered from one with nothing saved', async () => {
    await relaunch();
    expect(nativeConnectionUnanswered()).toBe(false);

    await signIn();
    vi.useFakeTimers();
    let open = () => {};
    phone.answers = new Promise((resolve) => { open = resolve; });
    const launch = relaunch();
    await vi.advanceTimersByTimeAsync(2500);
    await launch;
    expect(nativeMemoryUrl()).toBeUndefined();
    expect(nativeConnectionUnanswered()).toBe(true);

    open();
    await restoreNativeMemoryConnection();
    expect(nativeConnectionUnanswered()).toBe(false);
    expect(nativeMemoryUrl()).toBe(MEMORY);
  });
});

describe('disconnecting a phone', () => {
  it('has Memory end the key, then forgets it', async () => {
    await signIn();
    await expect(endMemoryConnection()).resolves.toBe(true);
    expect(memory.keys.size).toBe(0);
    expect(phone.saved.size).toBe(0);
    await relaunch();
    expect(nativeMemoryUrl()).toBeUndefined();
  });

  it('forgets the key offline too, and says that Memory was not told', async () => {
    await signIn();
    memory.down = true;
    await expect(endMemoryConnection()).resolves.toBe(false);
    expect(phone.saved.size).toBe(0);
  });
});
