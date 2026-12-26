import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { storedMemoryApiKey, storedMemoryToken } from '../src/memory/auth.js';
import {
  credentialsForMemory, explicitStoryWins, isBundledSampleStory, takeUrlCredentials, useStory,
} from '../src/story/useStory.js';
import { mount } from './mount.js';

let href: string;

/** Opens Atlas at an address, in a tab that has kept nothing yet. */
const open = (address: string, keeps = true) => {
  href = address;
  const values = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (!keeps) throw new Error('No storage');
      values.set(key, value);
    },
    removeItem: (key: string) => { values.delete(key); },
  });
  vi.stubGlobal('window', {
    get location() { return new URL(href); },
    history: { state: null, replaceState: (_state: unknown, _title: string, url: URL) => { href = url.href; } },
  });
};

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('local-only phone startup', () => {
  it.each(['', '?memory=https://example.invalid&token=link', '?story=https://example.invalid/p.json'])(
    'keeps the saved connection untouched and reads only the bundled story for %s', async (search) => {
      open('capacitor://localhost/' + search);
      vi.stubEnv('VITE_CI_LOCAL_ONLY', 'true');
      vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
      const address = 'https://saved.example/';
      vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'atlas.memory.address.v1' ? address : null });
      const grant = JSON.stringify({ accessToken: 'saved', refreshToken: 'refresh', expiresAt: Date.now() + 60_000 });
      sessionStorage.setItem('atlas.history.grant', grant);
      const request = vi.fn(async () => Response.json({
        schema: 'companion.atlas/story@1', id: 'world-postcards', title: 'Postcards', scenes: [],
      }));
      vi.stubGlobal('fetch', request);
      let result!: ReturnType<typeof useStory>;
      const { unmount } = mount(createElement(() => { result = useStory(); return null; }));
      try {
        await vi.waitFor(() => expect(result.loading).toBe(false));
        expect(request.mock.calls).toEqual([['/stories/world-postcards.json']]);
        expect(result.error).toBeNull();
        expect(result.isSample).toBe(true);
        expect(result.historyGrantActive).toBe(false);
        expect(result.memory).toBeNull();
        expect(sessionStorage.getItem('atlas.history.grant')).toBe(grant);
        expect(storedMemoryToken('https://example.invalid')).toBeUndefined();
      } finally { unmount(); }
    },
  );
});

describe('explicit story source', () => {
  const origin = 'https://atlas.example';

  it('labels the bundled sample as a demo even when its URL is explicit', () => {
    expect(isBundledSampleStory(null, origin)).toBe(true);
    expect(isBundledSampleStory('/stories/sample-pacific-journey.json', origin)).toBe(true);
    expect(isBundledSampleStory(`${origin}/stories/sample-pacific-journey.json`, origin)).toBe(true);
    expect(isBundledSampleStory('https://elsewhere.example/stories/sample-pacific-journey.json', origin)).toBe(false);
    expect(isBundledSampleStory('/stories/personal-journey.json', origin)).toBe(false);
  });

  it('chooses an explicit story over configured or saved Memory', () => {
    expect(explicitStoryWins('/stories/sample-pacific-journey.json', null)).toBe(true);
    expect(explicitStoryWins('/stories/sample-pacific-journey.json', 'https://memory.example')).toBe(true);
    expect(explicitStoryWins(null, null)).toBe(false);
  });
});

describe('Memory credentials follow their selected address', () => {
  const credentials = {
    urlToken: 'url-token', urlApiKey: 'url-key', storedToken: 'same-server-token',
    buildToken: 'build-token', buildApiKey: 'build-key',
  };

  it('accepts URL credentials only for an explicit ?memory= connection', () => {
    expect(credentialsForMemory('address-bar', credentials)).toEqual({ token: 'url-token', apiKey: 'url-key' });
    expect(credentialsForMemory('saved', credentials)).toEqual({ token: 'same-server-token', apiKey: undefined });
    expect(credentialsForMemory('saved', { ...credentials, storedToken: undefined })).toEqual({ token: undefined, apiKey: undefined });
    expect(credentialsForMemory(null, credentials)).toEqual({ token: 'same-server-token', apiKey: undefined });
  });

  it('uses a build credential only for the build Memory, after an exact-server token', () => {
    expect(credentialsForMemory('build', credentials)).toEqual({ token: 'same-server-token', apiKey: 'build-key' });
    expect(credentialsForMemory('build', { ...credentials, storedToken: undefined }))
      .toEqual({ token: 'build-token', apiKey: 'build-key' });
  });

  it('uses an API key this tab kept for the same server', () => {
    expect(credentialsForMemory('address-bar', { storedApiKey: 'kept-key' })).toEqual({ apiKey: 'kept-key' });
    expect(credentialsForMemory('address-bar', { ...credentials, storedApiKey: 'kept-key' }).apiKey).toBe('url-key');
  });
});

describe('credentials in the address', () => {
  const MEMORY = 'https://memory.example/api';

  it('move to this tab, and the rest of the address stays', () => {
    open(`https://atlas.example/?memory=${MEMORY}&token=url-token&apiKey=url-key&start=2024-01-01#map`);
    takeUrlCredentials();
    const left = new URL(href);
    expect([...left.searchParams.keys()]).toEqual(['memory', 'start']);
    expect(left.hash).toBe('#map');
    expect([storedMemoryToken(MEMORY), storedMemoryApiKey(MEMORY)]).toEqual(['url-token', 'url-key']);
    expect(storedMemoryApiKey('https://other.example/api')).toBeUndefined();

    // A new token for the same Memory does not lose the key that came with the last one.
    href = `https://atlas.example/?memory=${MEMORY}&token=newer`;
    takeUrlCredentials();
    expect([storedMemoryToken(MEMORY), storedMemoryApiKey(MEMORY)]).toEqual(['newer', 'url-key']);
  });

  it('stay where a reload can find them when this tab cannot keep them', () => {
    const address = `https://atlas.example/?memory=${MEMORY}&token=url-token`;
    open(address, false);
    takeUrlCredentials();
    expect(href).toBe(address);
  });

  it('are not taken from the address of an embed, which another site wrote', () => {
    open(`https://atlas.example/?embed=1&memory=${MEMORY}&token=url-token`);
    takeUrlCredentials();
    expect(storedMemoryToken(MEMORY)).toBeUndefined();
  });
});

describe('a story without a single date', () => {
  it('has the clock of today, wherever its places are', async () => {
    for (const lon of [undefined, 2.3, -122.4, 139.7]) {
      vi.stubGlobal('fetch', async () => Response.json({
        schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [],
        items: lon === undefined ? [] : [{ id: 'house', type: 'marker', title: 'The house', position: { lat: 40, lon } }],
      }));
      open('https://atlas.example/?story=/trip.json');
      let now!: ReturnType<typeof useStory>;
      const { unmount } = mount(createElement(() => { now = useStory(); return null; }));
      await vi.waitFor(() => expect(now.loading).toBe(false));
      unmount();
      expect([lon, now.story!.createdAt?.slice(0, 4)]).toEqual([lon, String(new Date().getUTCFullYear())]);
    }
  });
});

describe('a Memory with more than Atlas loads at once', () => {
  /** Answers for Companion, for a Memory with this many visits, and for a story file. */
  const online = (count: number) => vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/apps?slug=ci-memory')) return Response.json({ apps: [{ slug: 'ci-memory', url: 'https://memory.example/' }] });
    if (url.endsWith('.json')) return Response.json({ schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [] });
    const { first, after } = JSON.parse(String(init!.body)).variables as { first: number; after?: string };
    const from = Number(after ?? 0);
    const ids = Array.from({ length: Math.min(first, count - from) }, (_, i) => count - from - i);
    return Response.json({ data: { search: {
      totalCount: count,
      pageInfo: { hasNextPage: from + first < count, endCursor: String(from + first) },
      edges: ids.map((id) => ({ node: {
        __typename: 'EventType', id: `e${id}`, title: `Visit ${id}`, startTime: new Date(id * 3_600_000).toISOString(),
        locationCoordinates: { type: 'Point', coordinates: [10, 50] },
      } })),
    } } });
  });

  const load = async () => {
    let now!: ReturnType<typeof useStory>;
    const { unmount } = mount(createElement(() => { now = useStory(); return null; }));
    await vi.waitFor(() => expect(now.loading).toBe(false), { timeout: 20_000 });
    unmount();
    expect(now.error).toBeNull();
    return now;
  };

  it('shows the newest 2,000, also through an approval, and says how many there are', async () => {
    online(2300);
    open('https://atlas.example/');
    sessionStorage.setItem('atlas.history.grant', JSON.stringify({
      accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3_600_000,
    }));
    const { story, partial, historyGrantActive } = await load();
    expect(historyGrantActive).toBe(true);
    expect(story!.items).toHaveLength(2000);
    expect(story!.items!.at(-1)!.id).toBe('mem:e2300');
    expect(partial).toEqual({ shown: 2000, total: 2300 });
  }, 30_000);

  it('says nothing when all of it is on the globe, or something else is', async () => {
    online(120);
    const partial = async (query: string) => {
      open(`https://atlas.example/${query}`);
      return (await load()).partial;
    };
    expect(await partial('?memory=https://memory.example/api&memoryLimit=25')).toEqual({ shown: 25, total: 120 });
    expect(await partial('?memory=https://memory.example/api')).toBeNull();
    expect(await partial('?story=/trip.json')).toBeNull();
    expect(await partial('')).toBeNull();
  }, 30_000);
});
