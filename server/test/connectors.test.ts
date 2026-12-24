import { afterEach, describe, expect, it, vi } from 'vitest';

import { CiMemoryConnector, type MemoryQuery } from '../src/connectors.js';
import { fakeMemory, type FakeEvent } from './fake-memory.js';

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

describe('a search in Memory', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 2, 1, n)).toISOString();
  const photos = Array.from({ length: 250 }, (_, i): FakeEvent => ({ id: String(i), title: `Photo ${i}`, startTime: day(i), at: [-21, 64] }));

  function search(events: FakeEvent[], query: MemoryQuery) {
    const memory = fakeMemory(events);
    vi.stubGlobal('fetch', memory.fetch);
    return { memory, found: new CiMemoryConnector('https://memory.test').query(query) };
  }

  it('finds what the words say', async () => {
    const { found } = search([...photos, { id: 'whale', title: 'Whales with Anna', startTime: day(3), at: [-17, 66] }], { text: 'whales' });
    expect(await found).toMatchObject([{ id: 'mem:whale', caption: 'Whales with Anna', location: { lat: 66, lon: -17 } }]);
  });

  it.each([
    [undefined, 100, 1],
    [30, 30, 1],
    [220, 220, 3],
    [500, 250, 3],
  ])('with the limit %s gives the newest %i', async (limit, count, requests) => {
    const { memory, found } = search(photos, { limit });
    const ids = (await found).map(({ id }) => id);
    expect(ids).toEqual(Array.from({ length: count }, (_, i) => `mem:${249 - i}`));
    expect(memory.searches).toHaveLength(requests);
  });

  it('looks for the photos behind events that have none, but not forever', async () => {
    const places = photos.map((event): FakeEvent => ({ ...event, id: `place${event.id}`, media: 'none' }));
    const old: FakeEvent = { id: 'old', title: 'Old', startTime: '2020-01-01T00:00:00Z', at: [-21, 64] };
    expect(await search([...places, old], {}).found).toMatchObject([{ id: 'mem:old' }]);

    const many = Array.from({ length: 10 }, () => places).flat();
    const { memory, found } = search([...many, old], {});
    expect(await found).toEqual([]);
    expect(memory.searches).toHaveLength(20);
  });

  it.each([
    ['2026-02-28T12:00:00Z', 0],
    ['2026-02-28', 1],
    ['2026-02', 1],
    ['2026-12-31', 2],
    ['2026-12', 2],
    ['2026', 2],
  ])('until %s includes all of that day, month or year, unless it has a time of day', async (stop, count) => {
    const events: FakeEvent[] = ['2026-02-28T21:30:00Z', '2026-12-31T23:30:00Z', '2027-01-01T00:10:00Z']
      .map((startTime) => ({ id: startTime, title: 'Photo', startTime, at: [-21, 64] }));
    expect(await search(events, { timeRange: { start: '2026-02-01', stop } }).found).toHaveLength(count);
  });
});
