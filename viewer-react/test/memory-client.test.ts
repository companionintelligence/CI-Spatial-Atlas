import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { PLACES_QUERY, POSITION_TRACK_QUERIES, TooLargeForMemory, type Story } from '@companion-atlas/story';
import { fetchMemoryStory, fetchRecordedLegs, leavesOutTimeline, memoryGraphQL, memoryOrigin, saveStoryToMemory } from '../src/memory/client.js';

import { OLDER_MEMORY } from './memory-server.js';

const PORT = 4611;
const N = 250; // deliberately more than one server page
let mode: 'ok' | 'gqlerror' | 'unauth' | 'save' | 'older' | 'track' = 'ok';
/** Every query the server was sent, in order. */
let queries: string[] = [];
let lastHeaders: http.IncomingHttpHeaders = {};
let lastQuery = '';
let lastVariables: Record<string, unknown> = {};
let lastPath = '';

const mk = (i: number) => ({
  cursor: `c${i}`,
  node: {
    __typename: 'EventType', id: `e${i}`, title: `Memory ${i}`, description: null,
    startTime: new Date(Date.parse('2026-01-01T00:00:00Z') + i * 86400000).toISOString(), endTime: null,
    locationName: `Place ${i}`,
    locationCoordinates: { type: 'Point', coordinates: [(i % 180) - 90, (i % 80) - 40] },
    participantEntityIds: [], mediaContentType: 'image/jpeg',
    previewUrl: `/media/e${i}.png`, mediaUrl: `/media/e${i}.png`, mediaWidth: 10, mediaHeight: 10,
  },
});
const ALL = Array.from({ length: N }, (_, i) => mk(i));

const server = http.createServer(async (req, res) => {
  lastHeaders = req.headers;
  lastPath = req.url ?? '';
  let b = ''; for await (const c of req) b += c;
  const body = JSON.parse(b || '{}') as { query?: string; variables?: { first?: number; after?: string; startTime?: string; endTime?: string; bbox?: number[] } };
  lastQuery = body.query ?? '';
  queries.push(lastQuery);
  const { variables = {} } = body;
  lastVariables = variables;
  if (mode === 'older' && /\bexcludeEventTypes\b/.test(lastQuery)) { // a Memory from before the filter
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ errors: [{ message: OLDER_MEMORY, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }] }));
  }
  if (mode === 'gqlerror') { // Apollo/Nest return 400 WITH a valid errors body
    res.writeHead(400, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ errors: [{ message: 'Unknown argument "bbox" on field "search".' }] }));
  }
  if (mode === 'unauth') {
    res.writeHead(401, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ errors: [] }));
  }
  if (mode === 'save') {
    const tooLarge = b.length > 5000;
    res.writeHead(tooLarge ? 413 : 200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(tooLarge ? { statusCode: 413, message: 'request entity too large' }
      : { data: { createEvent: { id: 'e1', title: 'Trip' }, updateEvent: { id: 'e1' } } }));
  }
  if (mode === 'track') { // a made-up ride along the coast line from Cais do Sodré, each leg the same
    const ride = [[0, 38.7061, -9.1451], [10, 38.6966, -9.2037], [20, 38.6864, -9.311], [35, 38.7007, -9.4186]];
    const points = ride.map(([m, latitude, longitude]) => ({
      startTime: new Date(Date.parse('2026-06-03T10:00:00Z') + m! * 60_000).toISOString(), latitude, longitude, activityType: 'IN_TRAIN',
    }));
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ data: Object.fromEntries(Object.keys(variables).map(alias => [alias, { points, hasNextPage: false }])) }));
  }
  const first = Math.min(variables.first ?? 100, 100); // the server CLAMPS to 100
  const start = variables.after ? Number(String(variables.after).slice(1)) + 1 : 0;
  const slice = ALL.slice(start, start + first).map((edge) => {
    if (!lastQuery.includes('AtlasLocatedHistory')) return edge;
    const { description: _description, participantEntityIds: _participants, ...allowed } = edge.node;
    return { ...edge, node: allowed };
  });
  const last = slice[slice.length - 1];
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ data: { search: {
    totalCount: N,
    pageInfo: { hasNextPage: start + first < N, endCursor: last ? last.cursor : null },
    edges: slice,
  } } }));
});

beforeAll(() => new Promise<void>((r) => server.listen(PORT, r)));
afterAll(() => new Promise<void>((r) => { server.close(() => r()); }));

const src = { url: `http://localhost:${PORT}` };

describe('Companion Memory client', () => {
  it('pages through every located memory (server clamps first to 100)', async () => {
    mode = 'ok';
    const story = await fetchMemoryStory(src);
    // Asking for 200 used to be clamped to 100 with no paging: memory 101+ vanished.
    expect(story.media).toHaveLength(N);
    expect(story.media?.[0]?.id).toBe('mem:e249');
    expect(story.media?.at(-1)?.id).toBe('mem:e0');
    expect(lastQuery).toContain('sortOrder: "desc"');
  });

  it('sends CI-Server API keys through the dedicated header', async () => {
    mode = 'ok';
    await fetchMemoryStory({ ...src, apiKey: 'test-api-key' });
    expect(lastHeaders['x-api-key']).toBe('test-api-key');
  });

  it('passes bounded time and area filters and stops at the requested item limit', async () => {
    mode = 'ok';
    const story = await fetchMemoryStory({
      ...src, startTime: '2025-05-01T00:00:00.000Z', endTime: '2025-05-07T23:59:59.999Z',
      bbox: [-123, 32, -116, 38], maxItems: 25,
    });
    expect(story.media).toHaveLength(25);
    expect(lastVariables).toMatchObject({ first: 25, startTime: '2025-05-01T00:00:00.000Z',
      endTime: '2025-05-07T23:59:59.999Z', bbox: [-123, 32, -116, 38] });
  });

  it('says how much it left out, and nothing when it loaded all there is', async () => {
    mode = 'ok';
    const onPartial = vi.fn();
    await fetchMemoryStory({ ...src, maxItems: 25 }, { onPartial });
    expect(onPartial).toHaveBeenCalledExactlyOnceWith({ shown: 25, total: N });

    onPartial.mockClear();
    await fetchMemoryStory(src, { onPartial });
    await fetchMemoryStory({ ...src, maxItems: N }, { onPartial });
    expect(onPartial).not.toHaveBeenCalled();
  });

  it('uses the hosted /api/graphql endpoint while media stays at the site root', async () => {
    mode = 'ok';
    expect(memoryOrigin({ url: 'https://memory.example.com/api' })).toBe('https://memory.example.com');
    await fetchMemoryStory({ ...src, url: `${src.url}/api`, maxItems: 1 });
    expect(lastPath).toBe('/api/graphql');
  });

  it('maps a bounded history-scope response without requesting forbidden fields', async () => {
    mode = 'ok';
    const story = await fetchMemoryStory({ ...src, historyScope: true, maxItems: 3 });
    expect(story.media).toHaveLength(3);
    expect(lastQuery).toContain('hasLocation: true');
    expect(lastQuery).not.toMatch(/\bdescription\b|\bparticipantEntityIds\b|\bquery\s*:/);
    expect(story.media?.[0]?.uri).toContain('/media/');
  });

  it('asks a history grant for the location trail between stops and for nothing else', async () => {
    mode = 'track';
    const leg = {
      from: { lat: 38.7061, lon: -9.1451 }, to: { lat: 38.7007, lon: -9.4186 },
      startMs: Date.parse('2026-06-03T10:00:00Z'), endMs: Date.parse('2026-06-03T10:35:00Z'),
    };
    const { legs, error } = await fetchRecordedLegs({ ...src, historyScope: true }, [leg, leg]);
    expect(error).toBeUndefined();
    expect(legs.map(l => [l?.mode, l?.path.length])).toEqual([['train', 4], ['train', 4]]);
    expect(lastQuery).toBe(POSITION_TRACK_QUERIES[1]);
    // Ten minutes past each stop, for the fixes on the far side of it.
    expect(lastVariables).toMatchObject({ leg0: { startTime: '2026-06-03T09:50:00.000Z', endTime: '2026-06-03T10:45:00.000Z', maxPoints: 200 } });
    await expect(memoryGraphQL({ ...src, historyScope: true }, PLACES_QUERY, {})).rejects.toThrow(/located history only/);
    mode = 'gqlerror';
    const older = await fetchRecordedLegs(src, [leg]);
    expect(older.legs).toEqual([undefined]);
    expect(String(older.error)).toMatch(/Unknown argument/);
  });

  it('keeps the padding and the returned journey inside the link selection', async () => {
    mode = 'track';
    const startTime = '2026-06-03T10:00:00.000Z';
    const endTime = '2026-06-03T10:35:00.000Z';
    const leg = {
      from: { lat: 38.7061, lon: -9.1451 }, to: { lat: 38.7007, lon: -9.4186 },
      startMs: Date.parse(startTime), endMs: Date.parse(endTime),
    };
    const bbox: [number, number, number, number] = [-9.44, 38.68, -9.14, 38.71];
    const scope = { ...src, historyScope: true, startTime, endTime, bbox };
    const { legs } = await fetchRecordedLegs(scope, [{ ...leg, startMs: leg.startMs - 1 }, leg]);
    expect(legs[0]).toBeUndefined();
    expect(legs[1]?.mode).toBe('train');
    expect(lastVariables).toEqual({ leg0: { startTime, endTime: '2026-06-03T10:35:00.001Z', bbox, maxPoints: 200 } });
    // Both stops are in this smaller area but the fake server returns a fix south of it.
    const outside = await fetchRecordedLegs({ ...scope, bbox: [-9.44, 38.70, -9.14, 38.71] }, [leg]);
    expect(outside.legs).toEqual([null]);
    queries = [];
    await fetchRecordedLegs({ ...scope, bbox: [-9.2, 38.68, -9.14, 38.71] }, [leg]);
    expect(queries).toHaveLength(0);
  });

  it('leaves the Google Timeline kinds out, so thousands of visits cannot take the place of photos', async () => {
    mode = 'ok';
    for (const historyScope of [false, true]) {
      await fetchMemoryStory({ ...src, historyScope, maxItems: 1 });
      expect(lastVariables).toMatchObject({ excludeEventTypes: ['visit', 'travel', 'journey'] });
      expect(lastQuery).toMatch(/\$excludeEventTypes: \[String!\][\s\S]*\n\s+excludeEventTypes: \$excludeEventTypes\n/);
    }
    expect(leavesOutTimeline(src)).toBe(true);
  });

  it('asks a Memory from before that filter once and then as it did before', async () => {
    mode = 'older';
    for (const historyScope of [false, true]) {
      // An address of its own, so that nothing this suite learnt about the others counts.
      const older = { url: `${src.url}/older-${historyScope}`, historyScope };
      queries = [];
      const story = await fetchMemoryStory(older);
      expect(story.media).toHaveLength(N);
      // One refused request, then the three pages.
      expect(queries).toHaveLength(4);
      expect(queries[0]).toContain('excludeEventTypes');
      expect(queries.slice(1).some((query) => query.includes('excludeEventTypes'))).toBe(false);
      expect(lastVariables).not.toHaveProperty('excludeEventTypes');
      expect(leavesOutTimeline(older)).toBe(false);

      queries = [];
      expect((await fetchMemoryStory(older)).media).toHaveLength(N);
      expect(queries).toHaveLength(3);
    }
  });

  it('surfaces a GraphQL error returned with HTTP 400', async () => {
    mode = 'gqlerror';
    // Checking res.ok first threw away the only message that says what's wrong.
    await expect(fetchMemoryStory(src)).rejects.toThrow(/Unknown argument "bbox"/);
  });

  it('gives an actionable message on 401', async () => {
    mode = 'unauth';
    await expect(fetchMemoryStory(src)).rejects.toThrow(/sign in|token/i);
  });

  it('saves a journey without its photos when it is too large with them, and says so', async () => {
    mode = 'save';
    const journey = (photo: string) => ({
      schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [{ id: 'sb-a', title: 'Harbor' }],
      media: [{ id: 'sb-media-a', kind: 'image', uri: `data:image/png;base64,${photo}`, location: { lat: 1, lon: 2 } }],
    }) as unknown as Story;
    const [small, large] = [journey('AAAA'), journey('A'.repeat(6000))];
    expect(await saveStoryToMemory(src, small, { withoutPhotos: small })).toEqual({ id: 'e1', title: 'Trip' });
    expect(await saveStoryToMemory(src, large, { withoutPhotos: small })).toEqual({ id: 'e1', title: 'Trip', withoutPhotos: true });
    const failed = saveStoryToMemory(src, large);
    await expect(failed).rejects.toBeInstanceOf(TooLargeForMemory);
    await expect(failed).rejects.toThrow(/more than Companion Memory takes at once/);
  });

  it('does not send what no Memory takes, because the answer of the gateway cannot be read', async () => {
    mode = 'save';
    const story = (photo: string) => ({ schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [],
      media: [{ id: 'a', kind: 'image', uri: `data:image/png;base64,${photo}`, location: { lat: 1, lon: 2 } }] }) as unknown as Story;
    lastPath = '';
    await expect(saveStoryToMemory(src, story('A'.repeat(10 * 1024 * 1024)))).rejects.toBeInstanceOf(TooLargeForMemory);
    expect(lastPath).toBe('');
    // What counts is bytes. Here each letter has three.
    await expect(saveStoryToMemory(src, story('あ'.repeat(3.5 * 1024 * 1024)))).rejects.toBeInstanceOf(TooLargeForMemory);
    expect(lastPath).toBe('');
    expect(await saveStoryToMemory(src, story('A'.repeat(10 * 1024 * 1024)), { withoutPhotos: story('AAAA') })).toMatchObject({ withoutPhotos: true });
  });

  it('explains CORS/network failure instead of a bare TypeError', async () => {
    await expect(fetchMemoryStory({ url: 'http://localhost:4999' })).rejects.toThrow(/CORS|Couldn't reach/i);
  });
});
