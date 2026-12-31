import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MEMORY_CONNECTION_REQUIRED } from '../src/memory/scope.js';
import { storedMemoryApiKey, storedMemoryToken } from '../src/memory/auth.js';
import {
  credentialsForMemory, explicitStoryWins, isBundledSampleStory, takeUrlCredentials, useStory,
} from '../src/story/useStory.js';
import { mount, settle } from './mount.js';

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

afterEach(() => vi.unstubAllGlobals());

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

  it('are read after the #, which no server gets to see', async () => {
    const address = `https://atlas.example/?memory=${MEMORY}#token=after-token&apiKey=after-key`;
    open(address + '&map');
    takeUrlCredentials();
    const left = new URL(href);
    expect([[...left.searchParams.keys()], left.hash]).toEqual([['memory'], '#map']);
    expect([storedMemoryToken(MEMORY), storedMemoryApiKey(MEMORY)]).toEqual(['after-token', 'after-key']);

    // Also in a tab that cannot keep them, for as long as the page is open.
    open(address, false);
    const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ data: { search: { totalCount: 0, edges: [] } } }));
    vi.stubGlobal('fetch', request);
    let now!: ReturnType<typeof useStory>;
    const { unmount } = mount(createElement(() => { now = useStory(); return null; }));
    await vi.waitFor(() => expect(now.loading).toBe(false));
    unmount();
    expect(href).toBe(address);
    expect(request.mock.calls[0]![1]!.headers).toMatchObject({ authorization: 'Bearer after-token', 'x-api-key': 'after-key' });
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

describe('a deep link into personal history', () => {
  const page = 'https://atlas.ci.computer/?memoryStart=2019-06-18&memoryEnd=2019-06-18&memoryLimit=80';
  const load = async () => {
    let now!: ReturnType<typeof useStory>;
    const { unmount } = mount(createElement(() => { now = useStory(); return null; }));
    await vi.waitFor(() => expect(now.loading).toBe(false));
    unmount();
    return now;
  };

  it('never fetches a sample instead of the requested personal date unless explicitly chosen', async () => {
    const request = vi.fn(async () => Response.json({ schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [] }));
    vi.stubGlobal('fetch', request);
    open(page);
    expect(await load()).toMatchObject({ story: null, error: MEMORY_CONNECTION_REQUIRED, isSample: false });
    expect(request).not.toHaveBeenCalled();
    open(page + '&story=/stories/world-postcards.json');
    expect(await load()).toMatchObject({ isSample: true, error: null });
    expect(request).toHaveBeenCalledOnce();
  });

  it('sends only the selected civil day to a connected Memory and keeps the connection when empty', async () => {
    open(page + '&memory=https://memory.example/api&memoryZone=America/Los_Angeles');
    const request = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({ data: { search: { totalCount: 0, edges: [] } } }));
    vi.stubGlobal('fetch', request);
    expect(await load()).toMatchObject({ isSample: false, error: null, source: 'memory', story: { items: [] } });
    expect(JSON.parse(String(request.mock.calls[0]![1]!.body)).variables).toMatchObject({
      first: 80, startTime: '2019-06-18T07:00:00.000Z', endTime: '2019-06-19T06:59:59.999Z',
    });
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

it('loads the story again when it is asked to, and keeps what is on the map when that fails', async () => {
  const answers = [
    async () => Response.json({ schema: 'companion.atlas/story@1', id: 'trip', title: 'Before', scenes: [] }),
    async () => { throw new TypeError('Failed to fetch'); },
    async () => Response.json({ schema: 'companion.atlas/story@1', id: 'trip', title: 'After', scenes: [] }),
  ];
  vi.stubGlobal('fetch', () => answers.shift()!());
  open('https://atlas.example/?story=/trip.json');
  let now!: ReturnType<typeof useStory>;
  const seen = new Set<string>();
  const { unmount } = mount(createElement(() => {
    now = useStory();
    seen.add(`${now.story?.title ?? 'nothing'}${now.loading ? ' (loading)' : ''}${now.error ? ` (${now.error})` : ''}`);
    return null;
  }));
  await vi.waitFor(() => expect(now.loading).toBe(false));
  now.reload();
  await settle();
  expect(answers).toHaveLength(1);
  expect(now.story!.title).toBe('Before');
  now.reload();
  await vi.waitFor(() => expect(now.story!.title).toBe('After'));
  unmount();
  expect([...seen]).toEqual(['nothing (loading)', 'Before', 'After']);
});

it('asks the Companion Hub for a Memory once, and goes on with that one when the Hub is gone later', async () => {
  vi.resetModules();
  // As in a build with VITE_COMPANION_HUB_URL.
  vi.doMock('../src/discovery/companion.js', async (actual) => ({ ...await actual<object>(), companionHubFromEnv: () => 'https://hub.example' }));
  const { useStory } = await import('../src/story/useStory.js');
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (what: unknown) => {
    const { host } = new URL(String(what));
    asked.push(host);
    if (host === 'memory.example') return Response.json({ data: { search: { totalCount: 0, edges: [] } } });
    return asked.length > 1 ? new Response('', { status: 502 })
      : Response.json({ memory: { url: 'https://memory.example/api' } });
  });
  open('https://atlas.example/');
  let now!: ReturnType<typeof useStory>;
  const { unmount } = mount(createElement(() => { now = useStory(); return null; }));
  await vi.waitFor(() => expect(now.loading).toBe(false));
  const connected = { hub: 'https://hub.example', memory: true };
  expect(now).toMatchObject({ source: 'memory', isSample: false, companion: connected, story: { id: 'companion-memory' } });
  const before = now.story;
  now.reload();
  await vi.waitFor(() => expect(now.story).not.toBe(before));
  expect(now).toMatchObject({ source: 'memory', isSample: false, companion: connected, story: { id: 'companion-memory' } });
  unmount();
  expect(asked).toEqual(['hub.example', 'memory.example', 'memory.example']);
  vi.doUnmock('../src/discovery/companion.js');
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
