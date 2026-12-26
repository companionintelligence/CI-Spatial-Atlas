import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteDeviceData, startAfresh } from '../src/story/deviceData.js';

class Store implements Storage {
  private values: Map<string, string>;
  constructor(entries: Record<string, string>) { this.values = new Map(Object.entries(entries)); }
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.get(key) ?? null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, value); }
  get keys() { return [...this.values.keys()]; }
}

const makeDatabase = (name: string) => new Promise<void>((resolve, reject) => {
  const request = indexedDB.open(name, 1);
  request.onsuccess = () => { request.result.close(); resolve(); };
  request.onerror = () => reject(request.error);
});

let local: Store;
let tab: Store;
const secrets = new Map<string, string>();
const forgetCopies = vi.fn(async () => {});
let stuck = '';

beforeEach(async () => {
  local = new Store({
    'atlas.my-map': '1', 'atlas.drawn.v1': '[]', 'atlas.scrapbook.v1:me': '{}', 'atlas.scrapbook.v2:me': '{}', 'atlas.memory.address.v1': 'https://m.example',
    'atlas.position.v1.x': '{}', 'ci-memory.theme': 'dark', 'myatlas.note': 'another app',
  });
  tab = new Store({
    'atlas.memory.auth': '{}', 'companion-atlas:local-handoff:v1': '{}', 'other-app': '1',
    'atlas.history.grant': JSON.stringify({ accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 1e6 }),
  });
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', tab);
  secrets.clear();
  stuck = '';
  for (const key of ['atlas.memory.key', 'atlas.memory.url', 'atlas.memory.token', 'atlas.history.grant', 'atlas.history.pending']) {
    secrets.set(key, 'saved');
  }
  forgetCopies.mockClear();
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: {
      AtlasShell: { forget: forgetCopies },
      SecureStoragePlugin: {
        get: async ({ key }: { key: string }) => ({ value: secrets.get(key) ?? '' }),
        remove: async ({ key }: { key: string }) => {
          if (key === stuck) throw new Error('The Keychain said no');
          secrets.delete(key);
        },
      },
    },
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  for (const name of ['companion-atlas-my-map', 'companion-atlas-local-handoff', 'ci-memory']) await makeDatabase(name);
});

afterEach(() => vi.unstubAllGlobals());

const databases = async () => (await indexedDB.databases()).map(({ name }) => name);

describe('deleting everything on this device', () => {
  it('ends the sign-in, then deletes all that is Atlas’s and nothing of another app', async () => {
    await expect(deleteDeviceData()).resolves.toBeNull();

    expect(vi.mocked(fetch).mock.calls.map(([url]) => String(url))).toEqual(['https://hub.ci.computer/api/auth/oauth2/revoke']);
    expect(local.keys).toEqual(['ci-memory.theme', 'myatlas.note']);
    expect(tab.keys).toEqual(['other-app']);
    expect(await databases()).toEqual(['ci-memory']);
    expect([...secrets.keys()]).toEqual([]);
    expect(forgetCopies).toHaveBeenCalledWith({});
  });

  it('works offline, and says which sign-in is still listed', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(deleteDeviceData()).resolves.toEqual({
      kind: 'approval', href: 'https://hub.ci.computer/user-settings?tab=devices',
    });
    expect(secrets.size).toBe(0);
    expect(local.keys).toEqual(['ci-memory.theme', 'myatlas.note']);
  });

  it('says so when one part would not go, and still deletes the rest', async () => {
    stuck = 'atlas.memory.key';
    await expect(deleteDeviceData()).rejects.toThrow(/could not remove your saved sign-in/);
    expect([...secrets.keys()]).toEqual(['atlas.memory.key']);
    expect(local.keys).toEqual(['ci-memory.theme', 'myatlas.note']);
    expect(await databases()).toEqual(['ci-memory']);
    expect(forgetCopies).toHaveBeenCalled();
  });

  it('also deletes what the open page saves as it closes', async () => {
    const page = new EventTarget() as unknown as Window;
    const replace = vi.fn();
    vi.stubGlobal('window', Object.assign(page, { location: { href: 'https://atlas.example/?memory=https://m.example&t=5', replace } }));
    page.addEventListener('pagehide', () => local.setItem('atlas.position.v1.x', '{}'));

    startAfresh();
    page.dispatchEvent(new Event('pagehide'));
    expect(replace).toHaveBeenCalledWith('https://atlas.example/');
    expect(local.keys.filter((key) => key.startsWith('atlas.'))).toEqual([]);
  });
});
