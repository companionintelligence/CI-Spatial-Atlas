import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approvedHistoryMemory, approvedMemoryApiUrl, awaitHistoryGrant, beginHistoryGrant, cancelHistoryApproval,
  endHistoryGrant, forgetHistoryGrant, hasHistoryGrant, historyGrantUnanswered, pendingHistoryApproval,
  restoreHistoryGrant,
} from '../src/auth/historyGrant.js';
import { canUseApprovedHistoryGrant } from '../src/story/useStory.js';
import { memoryGraphQL } from '../src/memory/client.js';
import { LOCATED_HISTORY_QUERY } from '@companion-atlas/story';

class TabStorage implements Storage {
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});
const tokens = () => ({ access_token: 'history-access-test', refresh_token: 'history-refresh-test',
  token_type: 'Bearer', expires_in: 3600 });
const code = () => ({ deviceCode: 'device-test', userCode: 'ABCD-1234',
  verificationUrl: 'https://hub.ci.computer/device', intervalSeconds: 0.001,
  expiresAt: Date.now() + 5000 });

beforeEach(() => { vi.stubGlobal('sessionStorage', new TabStorage()); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('addressed Companion history approval', () => {
  it('requests the distinct device client with no browser cookies or Memory address', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      return json({ device_code: 'device-test', user_code: 'ABCD-1234',
        verification_uri_complete: 'https://hub.ci.computer/device?user_code=ABCD-1234',
        expires_in: 300, interval: 5 });
    }) as typeof fetch;
    const pending = await beginHistoryGrant(fetchImpl);
    expect(pending.userCode).toBe('ABCD-1234');
    expect(calls[0].url).toBe('https://hub.ci.computer/api/auth/device/code');
    expect(calls[0].init.credentials).toBe('omit');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.client_id).toBe('companion-atlas-history');
    expect(body).not.toHaveProperty('memory');
    expect(body).not.toHaveProperty('token');
  });

  it('accepts only an HTTPS app origin freshly returned by Portal', async () => {
    expect(approvedMemoryApiUrl('https://memory.example.test')).toBe('https://memory.example.test/api');
    for (const raw of ['http://memory.example.test', 'https://user:pass@memory.example.test',
      'https://memory.example.test/memory?view=list', 'https://memory.example.test/?token=x',
      'https://memory.example.test/#fragment']) {
      expect(approvedMemoryApiUrl(raw)).toBeNull();
    }

    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch);
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      // Portal filters by canonical app name but returns the Hub exposure slug.
      return json({ apps: [{ slug: 'ci-memory-ci-marketplace', url: 'https://memory.example.test/' }] });
    }) as typeof fetch;
    const approved = await approvedHistoryMemory(fetchImpl);
    expect(approved).toEqual({ url: 'https://memory.example.test/api',
      token: 'history-access-test', historyScope: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://hub.ci.computer/api/users/me/apps?slug=ci-memory');
    expect(calls[0].init.credentials).toBe('omit');
    expect((calls[0].init.headers as Record<string, string>).authorization).toBe('Bearer history-access-test');
    expect(forgetHistoryGrant('https://other.example/api')).toBe(false);
    expect(hasHistoryGrant()).toBe(true);
    expect(forgetHistoryGrant(approved.url)).toBe(true);
    expect(hasHistoryGrant()).toBe(false);
  });

  it('rejects missing or multiple approvals and never falls back to a pasted address', async () => {
    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch);
    for (const apps of [[], [
      { slug: 'ci-memory', url: 'https://memory-one.example/' },
      { slug: 'ci-memory', url: 'https://memory-two.example/' },
    ], [{ slug: 'ci-memory', url: 'https://evil.example/?token=x' }],
    [{ url: 'https://memory.example.test/' }]]) {
      const fetchImpl = vi.fn(async () => json({ apps })) as typeof fetch;
      await expect(approvedHistoryMemory(fetchImpl)).rejects.toThrow(/approved.*Memory|invalid approved/i);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
    const base = { explicitStory: null, memoryParam: null, configuredMemoryUrl: null,
      nativeMemoryUrl: null, embed: false };
    expect(canUseApprovedHistoryGrant(base)).toBe(true);
    expect(canUseApprovedHistoryGrant({ ...base, memoryParam: 'https://evil.example/api' })).toBe(false);
    expect(canUseApprovedHistoryGrant({ ...base, memoryParam: '' })).toBe(false);
    expect(canUseApprovedHistoryGrant({ ...base, configuredMemoryUrl: 'https://memory.example/api' })).toBe(false);
    expect(canUseApprovedHistoryGrant({ ...base, nativeMemoryUrl: 'https://saved.example/api' })).toBe(false);
    expect(canUseApprovedHistoryGrant({ ...base, explicitStory: '/stories/me.json' })).toBe(false);
    expect(canUseApprovedHistoryGrant({ ...base, embed: true })).toBe(false);
  });

  it('refreshes a rotating token once for simultaneous approved-app reads', async () => {
    sessionStorage.setItem('atlas.history.grant', JSON.stringify({ accessToken: 'expired',
      refreshToken: 'old-refresh', expiresAt: Date.now() - 1 }));
    let refreshes = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).endsWith('/oauth2/token')) {
        refreshes += 1;
        expect(init?.credentials).toBe('omit');
        return json(tokens());
      }
      return json({ apps: [{ slug: 'ci-memory', url: 'https://memory.example.test/' }] });
    }) as typeof fetch;
    const results = await Promise.all([approvedHistoryMemory(fetchImpl), approvedHistoryMemory(fetchImpl)]);
    expect(refreshes).toBe(1);
    expect(results[0].token).toBe('history-access-test');
    expect(results[1].url).toBe('https://memory.example.test/api');
  });

  it('cannot use the history bearer for broader GraphQL operations or cookies', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      json({ data: { search: { edges: [] } } })) as typeof fetch;
    vi.stubGlobal('fetch', fetchImpl);
    const src = { url: 'https://memory.example.test/api', token: 'history-access-test', historyScope: true };
    await expect(memoryGraphQL(src, 'query Places { places { totalCount } }', {})).rejects.toThrow(/located history only/);
    expect(fetchImpl).not.toHaveBeenCalled();
    await memoryGraphQL(src, LOCATED_HISTORY_QUERY, { first: 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchImpl).mock.calls[0][1]?.credentials).toBe('omit');
  });
});

describe('approval recovery', () => {
  afterEach(() => vi.useRealTimers());

  it('accepts just the matching Portal device page and strips unrelated query data', async () => {
    const offer = (url: string) => beginHistoryGrant(vi.fn(async () => json({
      device_code: 'device-test', user_code: 'ABCD-1234',
      verification_uri_complete: url, expires_in: 300, interval: 5,
    })) as typeof fetch);
    const valid = 'https://hub.ci.computer/device?user_code=ABCD-1234';
    expect((await offer(valid + '&extra=unused#fragment')).verificationUrl).toBe(valid);
    for (const raw of [valid.replace('hub.', 'other.'), valid.replace('/device', '/account'),
      valid.replace('1234', '4321'), valid.replace('https:', 'http:')]) {
      await expect(offer(raw)).rejects.toThrow(/invalid approval code/);
    }
  });

  it('reports blocked storage before asking the person to approve', async () => {
    const blocked = new TabStorage();
    blocked.setItem = () => { throw new Error('No storage'); };
    vi.stubGlobal('sessionStorage', blocked);
    const send = vi.fn();
    await expect(beginHistoryGrant(send)).rejects.toThrow(/storage/);
    expect(send).not.toHaveBeenCalled();
  });

  it('recovers from an interrupted request and a transient outage using the same code', async () => {
    vi.useFakeTimers();
    const retry = vi.fn();
    const send = vi.fn<typeof fetch>().mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(json(tokens()));
    const pending = awaitHistoryGrant({ ...code(), intervalSeconds: 5, expiresAt: Date.now() + 60_000 },
      undefined, send, retry);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30_001);
    await pending;
    expect(send).toHaveBeenCalledTimes(3);
    expect(retry).toHaveBeenLastCalledWith(false);
    expect(hasHistoryGrant()).toBe(true);
    for (const [, init] of send.mock.calls) {
      expect(JSON.parse(String(init?.body)).device_code).toBe('device-test');
      expect(init?.credentials).toBe('omit');
    }
  });

  it('honors slow_down, stops precisely at expiry and never polls a stale code', async () => {
    vi.useFakeTimers();
    const send = vi.fn<typeof fetch>().mockResolvedValueOnce(json({ error: 'slow_down' }, 400))
      .mockResolvedValueOnce(json({ error: 'authorization_pending' }, 400));
    const pending = expect(awaitHistoryGrant({ ...code(), intervalSeconds: 5, expiresAt: Date.now() + 18_000 },
      undefined, send)).rejects.toThrow(/expired/);
    await vi.advanceTimersByTimeAsync(14_999);
    expect(send).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(3001);
    await pending;
    expect(send).toHaveBeenCalledTimes(2);
    expect(hasHistoryGrant()).toBe(false);
  });

  it('does not save a grant that completed after its dialog closed', async () => {
    const controller = new AbortController();
    const send = vi.fn(async () => { controller.abort(); return json(tokens()); });
    await expect(awaitHistoryGrant(code(), controller.signal, send)).rejects.toMatchObject({ name: 'AbortError' });
    expect(hasHistoryGrant()).toBe(false);
  });

  it('keeps the approval when Companion has a bad moment while renewing it', async () => {
    sessionStorage.setItem('atlas.history.grant', JSON.stringify({ accessToken: 'expired',
      refreshToken: 'old-refresh', expiresAt: Date.now() - 1 }));
    await expect(approvedHistoryMemory(vi.fn(async () => json({}, 502)))).rejects.toThrow(/Couldn’t renew/);
    await expect(approvedHistoryMemory(vi.fn(async () => json({}, 400)))).rejects.toThrow(/expired/);
    expect(hasHistoryGrant()).toBe(true);
  });

  it('says so when the approved Memory answers only on its own computer', async () => {
    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch);
    const desktopApp = { slug: 'ci-memory', url: 'http://localhost:3030', reach: 'this-machine' };
    await expect(approvedHistoryMemory(vi.fn(async () => json({ apps: [desktopApp] }))))
      .rejects.toThrow(/only on the computer it runs on/);
  });

  it('ends at Companion when the person disconnects, and here whatever Companion answers', async () => {
    const approve = () => awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch);
    await approve();
    const send = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({}));
    await expect(endHistoryGrant(send as typeof fetch)).resolves.toBe(true);
    expect(String(send.mock.calls[0]![0])).toBe('https://hub.ci.computer/api/auth/oauth2/revoke');
    expect(String(send.mock.calls[0]![1]!.body)).toBe('token=history-refresh-test&client_id=companion-atlas-history');
    expect(hasHistoryGrant()).toBe(false);

    await approve();
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    await expect(endHistoryGrant(offline)).resolves.toBe(false);
    expect(hasHistoryGrant()).toBe(false);
  });

  it('ends the approval that a new one replaces', async () => {
    const approve = (n: number) => {
      const send = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({ ...tokens(), refresh_token: `refresh-${n}` }));
      return awaitHistoryGrant(code(), undefined, send as typeof fetch).then(() => send.mock.calls);
    };
    expect(await approve(1)).toHaveLength(1);
    const [, [address, init]] = await approve(2) as [unknown, [string, RequestInit]];
    expect(address).toBe('https://hub.ci.computer/api/auth/oauth2/revoke');
    expect(String(init.body)).toBe('token=refresh-1&client_id=companion-atlas-history');
    // The page moves on at once, and the request has to outlive it.
    expect(init.keepalive).toBe(true);
    expect(sessionStorage.getItem('atlas.history.grant')).toContain('refresh-2');
  });

  it('cannot resurrect a disconnected grant during a slow refresh', async () => {
    sessionStorage.setItem('atlas.history.grant', JSON.stringify({ accessToken: 'expired',
      refreshToken: 'old-refresh', expiresAt: Date.now() - 1 }));
    const send = vi.fn(async () => { forgetHistoryGrant(); return json(tokens()); });
    await expect(approvedHistoryMemory(send)).rejects.toThrow(/changed/);
    expect(send).toHaveBeenCalledTimes(1);
    expect(hasHistoryGrant()).toBe(false);
  });
});

describe('an approval in a duplicated browser tab', () => {
  const held = (over: object) => JSON.stringify({ accessToken: 'first', refreshToken: 'refresh-1', draftScope: 'one-approval', expiresAt: Date.now() - 1, ...over });
  const newer = { accessToken: 'second', refreshToken: 'refresh-2', draftScope: 'one-approval', expiresAt: Date.now() + 3_600_000 };

  class Channel extends EventTarget {
    static open: Channel[] = [];
    constructor(readonly name: string) { super(); Channel.open.push(this); }
    postMessage(data: unknown) {
      const others = Channel.open.filter((other) => other !== this && other.name === this.name);
      for (const other of others) queueMicrotask(() => other.dispatchEvent(new MessageEvent('message', { data: structuredClone(data) })));
    }
  }
  const portal = () => vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/oauth2/token')
    ? json({ ...tokens(), access_token: 'renewed', refresh_token: 'refresh-3' })
    : json({ apps: [{ slug: 'ci-memory', url: 'https://memory.example.test/' }] }));
  /** This tab, freshly loaded. */
  const load = async () => {
    vi.resetModules();
    return (await import('../src/auth/historyGrant.js')).approvedHistoryMemory;
  };

  beforeEach(() => {
    Channel.open = [];
    vi.stubGlobal('document', {});
    vi.stubGlobal('BroadcastChannel', Channel);
  });

  it('takes the tokens of the tab that has renewed it, because Companion ends an approval used twice', async () => {
    sessionStorage.setItem('atlas.history.grant', held({}));
    const other = new Channel('atlas.history.grant');
    other.addEventListener('message', (event) => {
      expect(JSON.stringify((event as MessageEvent).data)).not.toContain('refresh-1');
      other.postMessage({ grant: { ...newer, draftScope: 'another-approval', accessToken: 'not-mine' } });
      other.postMessage({ grant: newer });
    });
    const send = portal();
    await expect((await load())(send as typeof fetch)).resolves.toMatchObject({ token: 'second' });
    expect(send.mock.calls.map(([address]) => String(address))).toEqual(['https://hub.ci.computer/api/users/me/apps?slug=ci-memory']);
    expect(sessionStorage.getItem('atlas.history.grant')).toContain('refresh-2');
  });

  it('renews it itself when no other tab has newer ones', async () => {
    sessionStorage.setItem('atlas.history.grant', held({}));
    await expect((await load())(portal() as typeof fetch)).resolves.toMatchObject({ token: 'renewed' });
    expect(sessionStorage.getItem('atlas.history.grant')).toContain('refresh-3');
  });

  it('hands its tokens only to a copy of the same approval that is behind', async () => {
    sessionStorage.setItem('atlas.history.grant', JSON.stringify(newer));
    await (await load())(portal() as typeof fetch);
    const heard: unknown[] = [];
    const other = new Channel('atlas.history.grant');
    other.addEventListener('message', (event) => heard.push((event as MessageEvent).data));
    other.postMessage({ behind: { draftScope: 'another-approval', expiresAt: 0 } });
    other.postMessage({ behind: { draftScope: 'one-approval', expiresAt: newer.expiresAt } });
    await new Promise((resolve) => setTimeout(resolve));
    expect(heard).toEqual([]);
    other.postMessage({ behind: { draftScope: 'one-approval', expiresAt: 0 } });
    await new Promise((resolve) => setTimeout(resolve));
    expect(heard).toMatchObject([{ grant: { refreshToken: 'refresh-2' } }]);
  });
});

describe('approval in the phone apps', () => {
  const kept = new Map<string, string>();
  /** Set to stand for a phone that has just started and does not answer yet. */
  let answers: Promise<void>;
  let full = false;

  beforeEach(() => {
    kept.clear();
    answers = Promise.resolve();
    full = false;
    vi.stubGlobal('Capacitor', {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        SecureStoragePlugin: {
          get: async ({ key }: { key: string }) => {
            await answers;
            if (!kept.has(key)) throw new Error('Item with given key does not exist');
            return { value: kept.get(key) };
          },
          set: async ({ key, value }: { key: string; value: string }) => {
            if (full) throw new Error('No room');
            kept.set(key, value);
            return { value: true };
          },
          remove: async ({ key }: { key: string }) => { kept.delete(key); return { value: true }; },
        },
      },
    });
    vi.stubGlobal('location', { href: 'capacitor://localhost/' });
  });

  afterEach(() => {
    cancelHistoryApproval();
    vi.useRealTimers();
  });

  /** Closing the app ends its session storage; the Keychain stays. */
  const relaunch = async (send?: typeof fetch) => {
    vi.stubGlobal('sessionStorage', new TabStorage());
    expect(hasHistoryGrant()).toBe(false);
    await restoreHistoryGrant(send);
  };
  const begin = () => beginHistoryGrant(vi.fn(async () => json({
    device_code: 'device-test', user_code: 'ABCD-1234',
    verification_uri_complete: 'https://hub.ci.computer/device?user_code=ABCD-1234', expires_in: 300, interval: 5,
  })) as typeof fetch);

  it('outlives the app, follows each renewal, and ends with a disconnect', async () => {
    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json({ ...tokens(), expires_in: 1 })) as typeof fetch);
    await relaunch();
    expect(hasHistoryGrant()).toBe(true);

    // The token has run out, so opening the Memory renews it. A used refresh token must not come back.
    const send = vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/oauth2/token')
      ? json({ ...tokens(), access_token: 'renewed', refresh_token: 'second-refresh' })
      : json({ apps: [{ slug: 'ci-memory', url: 'https://memory.example.test' }] })) as typeof fetch;
    await expect(approvedHistoryMemory(send)).resolves.toMatchObject({ token: 'renewed' });
    expect([...kept.values()].join()).toContain('second-refresh');
    expect([...kept.values()].join()).not.toContain('history-refresh-test');

    expect(forgetHistoryGrant()).toBe(true);
    await relaunch();
    expect(hasHistoryGrant()).toBe(false);
  });

  it('keeps the tokens it just renewed on a phone whose storage is slower than Companion', async () => {
    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json({ ...tokens(), expires_in: 1 })) as typeof fetch);
    vi.useFakeTimers();
    const { SecureStoragePlugin: plugin } = (globalThis as unknown as {
      Capacitor: { Plugins: Record<string, Record<string, (options: object) => Promise<unknown>>> };
    }).Capacitor.Plugins;
    for (const name of ['get', 'set']) {
      const at = plugin![name]!;
      plugin![name] = async (options) => { await new Promise((resolve) => setTimeout(resolve, 200)); return at(options); };
    }
    // Renewing and naming the Memory each save the approval, one right after the other.
    await approvedHistoryMemory(vi.fn(async (input: RequestInfo | URL) => String(input).endsWith('/oauth2/token')
      ? json({ ...tokens(), refresh_token: 'second-refresh' })
      : json({ apps: [{ slug: 'ci-memory', url: 'https://memory.example.test' }] })) as typeof fetch);
    await vi.advanceTimersByTimeAsync(2000);
    expect(kept.get('atlas.history.grant')).toContain('second-refresh');
    expect(kept.get('atlas.history.grant')).toContain('memory.example.test');
  });

  it('is picked up at the next launch when the phone closed Atlas during the approval', async () => {
    await begin();
    const waiting = vi.fn<typeof fetch>(async () => json({ error: 'authorization_pending' }, 400));
    await relaunch(waiting);
    expect(pendingHistoryApproval()).toMatchObject({ userCode: 'ABCD-1234' });

    const approved = vi.fn<typeof fetch>(async () => json(tokens()));
    await relaunch(approved);
    expect(JSON.parse(String(approved.mock.calls[0]![1]!.body)).device_code).toBe('device-test');
    expect(hasHistoryGrant()).toBe(true);
    expect(pendingHistoryApproval()).toBeNull();

    // The code works once, so the next launch must not send it again.
    const again = vi.fn<typeof fetch>();
    await relaunch(again);
    expect(again).not.toHaveBeenCalled();
    expect(hasHistoryGrant()).toBe(true);
  });

  it('does not hold up a launch for a slow answer, and still takes that answer', async () => {
    await begin();
    vi.useFakeTimers();
    let answer = (_res: Response) => {};
    const launch = relaunch(vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
    await vi.advanceTimersByTimeAsync(4000);
    await launch;
    expect(hasHistoryGrant()).toBe(false);
    answer(json(tokens()));
    await vi.advanceTimersByTimeAsync(0);
    expect(hasHistoryGrant()).toBe(true);
  });

  it('drops a code that was declined or cancelled, and keeps it when only the sheet closed', async () => {
    const soon = { ...code(), intervalSeconds: 0.001 };
    const closed = new AbortController();
    await begin();
    await expect(awaitHistoryGrant(soon, closed.signal, vi.fn(async () => { closed.abort(); return json({}); })))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(pendingHistoryApproval()).not.toBeNull();
    await expect(awaitHistoryGrant(soon, undefined, vi.fn(async () => json({ error: 'access_denied' }, 400))))
      .rejects.toThrow(/declined/);
    expect(pendingHistoryApproval()).toBeNull();

    await begin();
    cancelHistoryApproval();
    await vi.waitFor(() => expect(kept.size).toBe(0));
  });

  it('says when the phone could not save it, and leaves no older copy behind', async () => {
    kept.set('atlas.history.grant', 'an earlier approval');
    full = true;
    await expect(awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch)).resolves.toBe(false);
    expect(hasHistoryGrant()).toBe(true);
    expect(kept.has('atlas.history.grant')).toBe(false);
  });

  it('tells a phone that has not answered from one with no approval', async () => {
    await relaunch();
    expect(historyGrantUnanswered()).toBe(false);

    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch);
    vi.useFakeTimers();
    let open = () => {};
    answers = new Promise((resolve) => { open = resolve; });
    const launch = relaunch();
    await vi.advanceTimersByTimeAsync(2500);
    await launch;
    expect(historyGrantUnanswered()).toBe(true);
    // Disconnecting now still ends it at Companion, once the phone has said what it is.
    open();
    const send = vi.fn<typeof fetch>(async () => json({}));
    await expect(endHistoryGrant(send)).resolves.toBe(true);
    expect(String(send.mock.calls[0]![1]!.body)).toContain('token=history-refresh-test');
    expect(historyGrantUnanswered()).toBe(false);
    expect(kept.size).toBe(0);
  });

  it('comes back once a slow phone answers', async () => {
    await awaitHistoryGrant(code(), undefined, vi.fn(async () => json(tokens())) as typeof fetch);
    vi.useFakeTimers();
    let open = () => {};
    answers = new Promise((resolve) => { open = resolve; });
    const launch = relaunch();
    await vi.advanceTimersByTimeAsync(2500);
    await launch;
    open();
    await restoreHistoryGrant();
    expect(historyGrantUnanswered()).toBe(false);
    expect(hasHistoryGrant()).toBe(true);
  });

  it('is asked for in the name of the app, so the person approving it knows what it is', async () => {
    const send = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => json({
      device_code: 'device-test', user_code: 'ABCD-1234',
      verification_uri_complete: 'https://hub.ci.computer/device?user_code=ABCD-1234', expires_in: 300, interval: 5,
    }));
    await beginHistoryGrant(send as typeof fetch);
    expect(JSON.parse(String(send.mock.calls[0]![1]!.body))).toMatchObject({ device_name: 'Atlas app', device_platform: 'iOS' });
  });
});
