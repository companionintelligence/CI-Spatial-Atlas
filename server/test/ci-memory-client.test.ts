import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { forgetTimelineFilter, queryLocatedMedia, queryRecordedLegs, saveStoryMemory, type CiMemoryClientConfig } from '../src/ci-memory-client.js';
import { CiMemoryConnector } from '../src/connectors.js';
import { loadStory } from '@companion-atlas/story';

function mockFetch(body: unknown, ok = true, status = 200): typeof fetch {
  return vi.fn(async () => ({ ok, status, json: async () => body })) as unknown as typeof fetch;
}

const endpoint = 'http://localhost:3030/graphql';

describe('queryLocatedMedia', () => {
  it('POSTs the search query with a bearer token and maps results (origin-prefixed)', async () => {
    const fetchImpl = mockFetch({
      data: {
        search: {
          edges: [
            {
              node: {
                __typename: 'EventType',
                id: 'evt_1',
                title: 'Pin',
                startTime: '2026-05-09T09:14:00Z',
                locationCoordinates: { type: 'Point', coordinates: [-9.1366, 38.7077] },
                previewUrl: '/companion/t.jpg?sig=1',
                mediaUrl: '/companion/f.jpg?sig=1',
                mediaContentType: 'image/jpeg',
              },
            },
          ],
        },
      },
    });
    const cfg: CiMemoryClientConfig = { endpoint, token: 'portal-token', apiKey: 'memory-api-key', fetchImpl };
    const items = await queryLocatedMedia(cfg, { first: 50 });

    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe('mem:evt_1');
    expect(items[0]!.uri).toBe('http://localhost:3030/companion/f.jpg?sig=1'); // relative → absolutized to endpoint origin
    expect(items[0]!.location).toEqual({ lat: 38.7077, lon: -9.1366 });

    // request shape
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(url).toBe(endpoint);
    expect((init as RequestInit).method).toBe('POST');
    expect((init as { headers: Record<string, string> }).headers.authorization).toBe('Bearer portal-token');
    expect((init as { headers: Record<string, string> }).headers['x-api-key']).toBe('memory-api-key');
    const sent = JSON.parse((init as { body: string }).body);
    expect(sent.query).toContain('includeTypes: ["event"]');
    expect(sent.query).toContain('sortOrder: "desc"');
    expect(sent.variables.first).toBe(50);
  });

  it('names a signed file of a Memory by the path that serves it', async () => {
    const signed = '/companion/00000000-0000-4000-8000-000000000001?X-Amz-Expires=300&X-Amz-Signature=s1';
    const fetchImpl = mockFetch({ data: { search: { edges: [{ node: {
      __typename: 'EventType', id: 'evt_1', locationCoordinates: { type: 'Point', coordinates: [-9.1366, 38.7077] },
      previewUrl: signed, mediaUrl: signed, mediaContentType: 'image/jpeg',
    } }] } } });
    const [photo] = await queryLocatedMedia({ endpoint, fetchImpl });
    expect(photo!.uri).toBe(`http://localhost:3030/static${signed}`);
    expect(photo!.thumbnailUri).toBe(photo!.uri);
  });

  it('throws on a GraphQL error payload', async () => {
    const cfg: CiMemoryClientConfig = { endpoint, fetchImpl: mockFetch({ errors: [{ message: 'boom' }] }) };
    await expect(queryLocatedMedia(cfg)).rejects.toThrow(/boom/);
  });

  it('says that Memory did not answer when it cannot be reached, or is something else', async () => {
    const unreachable = vi.fn(async () => { throw new TypeError('fetch failed'); });
    const page = vi.fn(async () => new Response('<!doctype html>'));
    for (const fetchImpl of [unreachable, page]) {
      await expect(queryLocatedMedia({ endpoint, fetchImpl })).rejects.toThrow('Companion Memory did not answer.');
    }
  });

  it('throws on a non-2xx response', async () => {
    const cfg: CiMemoryClientConfig = { endpoint, fetchImpl: mockFetch({}, false, 401) };
    await expect(queryLocatedMedia(cfg)).rejects.toThrow(/HTTP 401/);
  });

  it('says why Memory refused a query it could not read', async () => {
    const refused = { errors: [{ message: 'Unknown argument "bbox" on field "search".' }] };
    await expect(queryLocatedMedia({ endpoint, fetchImpl: mockFetch(refused, false, 400) }))
      .rejects.toThrow('Companion Memory: Unknown argument "bbox" on field "search".');
  });
});

describe('queryLocatedMedia and Google Timeline', () => {
  /** What a Memory from before `excludeEventTypes` answers a query that names it (graphql-js 16). */
  const OLDER = 'Field "excludeEventTypes" is not defined by type "SearchInput". Did you mean "excludeTypes", "eventTypes", or "includeTypes"?';
  const photo = { node: {
    __typename: 'EventType', id: 'evt_1', title: 'Pin', startTime: '2026-05-09T09:14:00Z',
    locationCoordinates: { type: 'Point', coordinates: [-9.1366, 38.7077] },
    previewUrl: '/companion/t.jpg?sig=1', mediaUrl: '/companion/f.jpg?sig=1', mediaContentType: 'image/jpeg',
  } };
  /** A Memory with the filter or without it, with what it was sent. */
  function memory(hasFilter: boolean) {
    const sent: { query: string; variables: Record<string, unknown> }[] = [];
    const fetchImpl = vi.fn(async (_url: unknown, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as (typeof sent)[number];
      sent.push(body);
      const refuse = !hasFilter && body.query.includes('excludeEventTypes');
      return { ok: !refuse, status: refuse ? 400 : 200,
        json: async () => (refuse ? { errors: [{ message: OLDER }] } : { data: { search: { edges: [photo] } } }) };
    }) as unknown as typeof fetch;
    return { sent, fetchImpl };
  }

  beforeEach(() => { forgetTimelineFilter(); });
  afterEach(() => { vi.useRealTimers(); });

  it('leaves out the visits, travel and journeys, which would fill the pages before a photo', async () => {
    const { sent, fetchImpl } = memory(true);
    expect(await queryLocatedMedia({ endpoint, fetchImpl })).toHaveLength(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.variables.excludeEventTypes).toEqual(['visit', 'travel', 'journey']);
    expect(sent[0]!.query).toMatch(/\n\s+excludeEventTypes: \$excludeEventTypes\n/);
  });

  it('asks only a Memory from before the filter as before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { sent, fetchImpl } = memory(false);
    expect(await queryLocatedMedia({ endpoint, fetchImpl })).toHaveLength(1);
    expect(sent.map(({ query }) => query.includes('excludeEventTypes'))).toEqual([true, false]);
    expect(sent[1]!.variables).not.toHaveProperty('excludeEventTypes');

    // Learnt once: the next search is one request.
    sent.length = 0;
    await queryLocatedMedia({ endpoint, fetchImpl });
    expect(sent.map(({ query }) => query.includes('excludeEventTypes'))).toEqual([false]);

    // Another Memory is asked for itself.
    const other = memory(true);
    await queryLocatedMedia({ endpoint: 'http://other:3030/graphql', fetchImpl: other.fetchImpl });
    expect(other.sent[0]!.variables.excludeEventTypes).toEqual(['visit', 'travel', 'journey']);

    // A Memory can be updated while this server runs, so it is asked again after an hour.
    vi.setSystemTime(Date.now() + 60 * 60_000);
    sent.length = 0;
    await queryLocatedMedia({ endpoint, fetchImpl });
    expect(sent.map(({ query }) => query.includes('excludeEventTypes'))).toEqual([true, false]);
  });
});

describe('saveStoryMemory', () => {
  it('sends a createEvent mutation built from the story, and writes the rest of it to that event', async () => {
    const fetchImpl = mockFetch({ data: { createEvent: { id: 'evt_saved', title: 'T' }, updateEvent: { id: 'evt_saved' } } });
    const story = loadStory({
      schema: 'companion.atlas/story@1',
      id: 'story-x',
      title: 'My Trip',
      timeline: { start: '2026-01-01T00:00:00Z', stop: '2026-01-02T00:00:00Z' },
      media: [{ id: 'm', kind: 'image', uri: 'u', location: { lat: 1, lon: 2 } }],
      scenes: [],
      access: { visibility: 'unlisted' },
    });
    const res = await saveStoryMemory({ endpoint, token: 't', fetchImpl }, story, 'https://atlas/?story=story-x');
    expect(res?.id).toBe('evt_saved');

    const [sent, update] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map(([, init]) => JSON.parse((init as { body: string }).body));
    expect(sent.query).toContain('createEvent');
    expect(sent.variables.input.sourceSystem).toBe('companion-atlas');
    expect(sent.variables.input.sourceId).toBe('story-x');
    expect(sent.variables.input.sharingLevel).toBe('private');
    expect(sent.variables.input.locationCoordinates).toEqual({ type: 'Point', coordinates: [2, 1] });
    expect(update.query).toContain('updateEvent');
    expect(update.variables.input).toEqual({ id: 'evt_saved', metadata: sent.variables.input.metadata });
  });
});

describe('queryRecordedLegs', () => {
  // A made-up ride along the coast line from Cais do Sodré to Cascais.
  const leg = {
    from: { lat: 38.7061, lon: -9.1451 }, to: { lat: 38.7007, lon: -9.4186 },
    startMs: Date.parse('2026-06-03T10:00:00Z'), endMs: Date.parse('2026-06-03T10:35:00Z'),
  };
  const points = [[0, 38.7061, -9.1451], [10, 38.6966, -9.2037], [20, 38.6864, -9.311], [35, 38.7007, -9.4186]]
    .map(([m, latitude, longitude]) => ({ startTime: new Date(leg.startMs + m! * 60_000).toISOString(), latitude, longitude, activityType: 'IN_TRAIN' }));

  it('asks for every leg in one request and maps the answer', async () => {
    const fetchImpl = mockFetch({ data: { leg0: { points, hasNextPage: false }, leg1: { points: [], hasNextPage: false } } });
    const legs = await queryRecordedLegs({ endpoint, token: 'portal-token', fetchImpl }, [leg, leg]);
    expect(legs.map((l) => l && [l.mode, l.path.length])).toEqual([['train', 4], null]);
    const [, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    const sent = JSON.parse((init as { body: string }).body);
    expect(sent.query).toContain('leg1: positionTrack(input: $leg1)');
    // Ten minutes before the leg, for the fix on the far side of its first stop.
    expect(sent.variables.leg1).toMatchObject({ startTime: '2026-06-03T09:50:00.000Z', maxPoints: 200 });
  });

  it('throws when Memory has no positionTrack', async () => {
    const cfg: CiMemoryClientConfig = { endpoint, fetchImpl: mockFetch({ errors: [{ message: 'Cannot query field "positionTrack"' }] }) };
    await expect(queryRecordedLegs(cfg, [leg])).rejects.toThrow(/positionTrack/);
  });

  it('asks nothing of a Memory that is not set up', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      expect(await new CiMemoryConnector('').recordedLegs([leg])).toEqual([undefined]);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
