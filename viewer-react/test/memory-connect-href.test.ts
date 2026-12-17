import { describe, expect, it } from 'vitest';

import { historyConnectHref, memoryConnectHref } from '../src/ui/memoryConnectHref.js';

const PAGE = 'https://atlas.example/?view=abc&memory=https%3A%2F%2Fold.example';

describe('memoryConnectHref', () => {
  it('points ?memory= at the typed address and keeps the rest of the page', () => {
    expect(memoryConnectHref(PAGE, 'https://demo-1.example.ts.net')).toBe(
      'https://atlas.example/?view=abc&memory=https%3A%2F%2Fdemo-1.example.ts.net%2F',
    );
  });

  it('adds the parameter to a page that has none', () => {
    expect(memoryConnectHref('https://atlas.example/', 'https://memory.example.com/api')).toBe(
      'https://atlas.example/?memory=https%3A%2F%2Fmemory.example.com%2Fapi',
    );
  });

  it('accepts a local development address over plain HTTP', () => {
    expect(memoryConnectHref('http://localhost:4174/', 'http://localhost:8787')).toBe(
      'http://localhost:4174/?memory=http%3A%2F%2Flocalhost%3A8787%2F',
    );
  });

  it('trims the typed address', () => {
    expect(memoryConnectHref(PAGE, '  https://memory.example.com  ')).toBe(
      'https://atlas.example/?view=abc&memory=https%3A%2F%2Fmemory.example.com%2F',
    );
  });

  it('turns a copied hosted Memory page into its API address', () => {
    expect(memoryConnectHref(
      'https://atlas.ci.computer/',
      'https://ci-memory-ci-marketplace-core-2-aa.ci0.pw/memory?view=list',
    )).toBe('https://atlas.ci.computer/?memory=https%3A%2F%2Fci-memory-ci-marketplace-core-2-aa.ci0.pw%2Fapi');
  });

  it('routes a Marketplace Memory root to its API and leaves standalone roots alone', () => {
    for (const [address, expected] of [
      ['https://ci-memory-ci-marketplace-core-2-aa.ci0.pw', 'https://ci-memory-ci-marketplace-core-2-aa.ci0.pw/api'],
      ['https://ci-memory.example', 'https://ci-memory.example/'],
      ['https://other.ci0.pw', 'https://other.ci0.pw/'],
    ]) {
      const clean = new URL(memoryConnectHref('https://atlas.example/?code=a&state=b&xrReturn=1&t=123#old', address)!);
      expect([...clean.searchParams]).toEqual([['memory', expected]]);
      expect(clean.hash).toBe('');
    }
  });

  it('drops old server credentials and a story when selecting a new Memory', () => {
    const page = 'https://atlas.example/?story=https%3A%2F%2Fpublic.example%2Fstory.json&memory=https%3A%2F%2Fold.example&token=old-secret&apiKey=old-key&view=abc';
    expect(memoryConnectHref(page, 'https://new.example')).toBe(
      'https://atlas.example/?memory=https%3A%2F%2Fnew.example%2F&view=abc',
    );
  });

  it('refuses anything that is not a web address', () => {
    expect(memoryConnectHref(PAGE, '')).toBeNull();
    expect(memoryConnectHref(PAGE, 'demo-1')).toBeNull();
    expect(memoryConnectHref(PAGE, 'ftp://memory.example.com')).toBeNull();
    expect(memoryConnectHref(PAGE, 'javascript:alert(1)')).toBeNull();
    expect(memoryConnectHref(PAGE, 'http://memory.example.com')).toBeNull();
    expect(memoryConnectHref(PAGE, 'https://user:pass@memory.example.com')).toBeNull();
    expect(memoryConnectHref(PAGE, 'https://memory.example.com/memory?token=secret')).toBeNull();
    expect(memoryConnectHref(PAGE, 'https://memory.example.com/#token')).toBeNull();
    expect(memoryConnectHref(PAGE, 'https://memory.example.com/?token=secret')).toBeNull();
  });
});

describe('return from history approval', () => {
  it('resets old sources and handoffs while preserving the chosen day and headset', () => {
    const next = historyConnectHref(PAGE + '&memoryStart=2026-01-03&renderer=xr&t=10&xrReturn=1&story=sample&token=old&code=secret#other');
    expect(next).toBe('https://atlas.example/?memoryStart=2026-01-03&renderer=xr');
  });

  it('keeps the requested AR mode', () => {
    expect(historyConnectHref('https://atlas.example/?view=ar&apiKey=old')).toBe('https://atlas.example/?view=ar');
  });
});
