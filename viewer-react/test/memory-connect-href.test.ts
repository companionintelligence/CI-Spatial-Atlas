import { describe, expect, it } from 'vitest';

import { memoryConnectHref } from '../src/ui/memoryConnectHref.js';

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
