import { afterEach, expect, it, vi } from 'vitest';

import { CiMemoryConnector } from '../src/connectors.js';

afterEach(() => vi.unstubAllGlobals());

it('sends the server’s own key only for a request without a sign-in', async () => {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ data: { search: { edges: [] } } }));
  vi.stubGlobal('fetch', fetch);
  const memory = new CiMemoryConnector('https://memory.test', 'operator-token', 'operator-key');
  await memory.query({}, 'their-token');
  await memory.query({});

  expect(fetch.mock.calls.map(([, init]) => init.headers)).toEqual([
    { 'content-type': 'application/json', authorization: 'Bearer their-token' },
    { 'content-type': 'application/json', authorization: 'Bearer operator-token', 'x-api-key': 'operator-key' },
  ]);
});
