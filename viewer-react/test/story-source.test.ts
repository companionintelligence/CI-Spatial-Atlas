import { afterEach, describe, expect, it, vi } from 'vitest';
import { storedMemoryApiKey, storedMemoryToken } from '../src/memory/auth.js';
import {
  credentialsForMemory, explicitStoryWins, isBundledSampleStory, takeUrlCredentials,
} from '../src/story/useStory.js';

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
  let href: string;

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
