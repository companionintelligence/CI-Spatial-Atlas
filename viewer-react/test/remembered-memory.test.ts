import { describe, expect, it } from 'vitest';

import {
  confirmMemoryUrl,
  pendingMemoryUrl,
  forgetMemoryUrl,
  memoryAddress,
  rememberMemoryUrl,
  rememberedMemoryUrl,
  selectedBrowserMemory,
  type AddressStorage,
} from '../src/story/rememberedMemory.js';

function storage(): AddressStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

describe('remembered Memory address for a PWA launch', () => {
  it('keeps only the selected address and forgets it', () => {
    const store = storage();
    expect(rememberedMemoryUrl(store)).toBeNull();
    expect(rememberMemoryUrl(' https://memory.example/api ', store)).toBe(true);
    expect(rememberedMemoryUrl(store)).toBe('https://memory.example/api');
    expect([...store.values.values()]).toEqual(['https://memory.example/api']);
    expect(forgetMemoryUrl(store)).toBe(true);
    expect(rememberedMemoryUrl(store)).toBeNull();
  });

  it('does not save credentials or a URL carrying query data', () => {
    const store = storage();
    for (const input of [
      'https://user:secret@memory.example',
      'https://memory.example/?token=secret',
      'https://memory.example/#secret',
      'javascript:alert(1)',
    ]) {
      expect(memoryAddress(input)).toBeNull();
      expect(rememberMemoryUrl(input, store)).toBe(false);
    }
    expect(store.values.size).toBe(0);
  });

  it('uses a saved URL only after explicit links and build configuration', () => {
    const saved = 'https://saved.example/';
    expect(selectedBrowserMemory('', undefined, true, saved)).toEqual({ url: saved, source: 'saved' });
    expect(selectedBrowserMemory('?memory=https://linked.example', 'https://built.example', true, saved))
      .toEqual({ url: 'https://linked.example', source: 'address-bar' });
    expect(selectedBrowserMemory('', 'https://built.example', true, saved))
      .toEqual({ url: 'https://built.example', source: 'build' });
    expect(selectedBrowserMemory('?story=https://public.example/story.json', undefined, true, saved))
      .toEqual({ url: null, source: null });
    expect(selectedBrowserMemory('?story=%20%20&memory=https://linked.example', undefined, true, saved))
      .toEqual({ url: 'https://linked.example', source: 'address-bar' });
    expect(selectedBrowserMemory('?story=%20%20', undefined, true, saved))
      .toEqual({ url: saved, source: 'saved' });
    expect(selectedBrowserMemory('?embed=1&memory=https://linked.example', undefined, false, saved))
      .toEqual({ url: null, source: null });
  });

  it('still works when browser storage is unavailable', () => {
    const blocked: AddressStorage = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('blocked'); },
      removeItem: () => { throw new Error('blocked'); },
    };
    expect(rememberedMemoryUrl(blocked)).toBeNull();
    expect(rememberMemoryUrl('https://memory.example', blocked)).toBe(false);
    expect(forgetMemoryUrl(blocked)).toBe(false);
  });
});

describe('direct server confirmation', () => {
  it('keeps a working saved address until an explicitly entered replacement loads', () => {
    const tab = storage();
    const local = storage();
    rememberMemoryUrl('https://old.example/api', local);
    pendingMemoryUrl('https://new.example/api', tab);
    expect(rememberedMemoryUrl(local)).toBe('https://old.example/api');
    confirmMemoryUrl('https://shared.example/api', tab, local);
    expect(rememberedMemoryUrl(local)).toBe('https://old.example/api');
    pendingMemoryUrl('https://new.example/api', tab);
    confirmMemoryUrl('https://new.example/api', tab, local);
    expect(rememberedMemoryUrl(local)).toBe('https://new.example/api');
    expect(tab.values.size).toBe(0);
  });

  it('does not remember credentials or a canceled attempt', () => {
    const tab = storage();
    const local = storage();
    pendingMemoryUrl('https://new.example/api?token=unsafe', tab);
    expect(tab.values.size).toBe(0);
    pendingMemoryUrl('https://new.example/api', tab);
    pendingMemoryUrl(null, tab);
    confirmMemoryUrl('https://new.example/api', tab, local);
    expect(rememberedMemoryUrl(local)).toBeNull();
  });
});
