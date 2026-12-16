import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  approvedHistoryMemory, approvedMemoryApiUrl, awaitHistoryGrant, beginHistoryGrant,
  forgetHistoryGrant, hasHistoryGrant,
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
