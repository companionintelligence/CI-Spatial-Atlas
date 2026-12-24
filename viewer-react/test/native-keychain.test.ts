/**
 * The phone's secure storage, as the viewer reads it: an empty key, a key the phone cannot open and
 * a phone that does not answer are three different things, and a save counts only once it is there.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readSecret, removeSecret, writeSecret } from '../src/memory/nativeKeychain.js';

const EMPTY = { message: 'Item with given key does not exist' };

function install(store: Partial<Record<'get' | 'set' | 'remove', (options: { key: string; value?: string }) => Promise<unknown>>>) {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, Plugins: { SecureStoragePlugin: store } });
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('reading', () => {
  it('gives the stored value, and null where nothing was stored', async () => {
    install({ get: async ({ key }) => { if (key === 'atlas.token') return { value: 'a.b.c' }; throw EMPTY; } });
    expect(await readSecret('atlas.token')).toBe('a.b.c');
    expect(await readSecret('atlas.other')).toBeNull();
  });

  it('rejects when there is a value the phone could not open', async () => {
    install({ get: async () => { throw { message: 'The Keychain couldn’t be read (-25308).' }; } });
    await expect(readSecret('atlas.token')).rejects.toMatchObject({ message: expect.stringContaining('-25308') });
  });

  it('gives up on a phone that does not answer', async () => {
    vi.useFakeTimers();
    install({ get: () => new Promise(() => {}) });
    const read = readSecret('atlas.token');
    await vi.advanceTimersByTimeAsync(3000);
    expect(await read).toBeNull();
  });
});

describe('writing', () => {
  it('is done once the value can be read back', async () => {
    const saved = new Map<string, string>();
    install({
      set: async ({ key, value }) => { saved.set(key, value!); return { value: true }; },
      get: async ({ key }) => ({ value: saved.get(key) }),
    });
    expect(await writeSecret('atlas.token', 'a.b.c')).toBe(true);
  });

  it('is not done when the phone refuses, or says yes and keeps something else', async () => {
    install({ set: async () => { throw new Error('no Keystore'); }, get: async () => ({ value: 'a.b.c' }) });
    expect(await writeSecret('atlas.token', 'a.b.c')).toBe(false);
    install({ set: async () => ({ value: true }), get: async () => ({ value: 'an older one' }) });
    expect(await writeSecret('atlas.token', 'a.b.c')).toBe(false);
  });
});

describe('removing', () => {
  it('says so when the value is still there', async () => {
    install({ remove: async () => { throw new Error('The value couldn’t be removed.'); } });
    await expect(removeSecret('atlas.token')).rejects.toThrow('removed');
  });
});

it('keeps nothing where there is no phone app', async () => {
  expect(await writeSecret('atlas.token', 'a.b.c')).toBe(false);
  expect(await readSecret('atlas.token')).toBeNull();
  await expect(removeSecret('atlas.token')).resolves.toBeUndefined();
});
