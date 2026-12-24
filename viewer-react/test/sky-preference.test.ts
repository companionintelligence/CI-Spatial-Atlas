import { afterEach, expect, it, vi } from 'vitest';
import { rememberSky, skyWanted } from '../src/renderers/sky/preference.js';

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps the realistic sky off on a device where somebody turned it off', () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) });
  expect(skyWanted()).toBe(true);
  rememberSky(false);
  expect(skyWanted()).toBe(false);
  rememberSky(true);
  expect(skyWanted()).toBe(true);
});

it('draws it where a browser keeps nothing', () => {
  const denied = () => { throw new Error('Access denied'); };
  vi.stubGlobal('localStorage', { getItem: denied, setItem: denied });
  expect(() => rememberSky(false)).not.toThrow();
  expect(skyWanted()).toBe(true);
});
