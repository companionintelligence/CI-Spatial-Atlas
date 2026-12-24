/** The MCP tools one after another, the way an assistant uses them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadStory } from '@companion-atlas/story';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { CiMemoryConnector, HermesConnector, OpenClawConnector } from '../src/connectors.js';
import { createAtlasMcpServer } from '../src/mcp.js';
import { InMemoryStore } from '../src/store.js';
import { fakeMemory } from './fake-memory.js';

const memory = fakeMemory([
  { id: '1', title: 'Whales off Husavik', startTime: '2026-03-18T15:00:00.000Z', at: [-17.34, 66.04] },
  { id: '2', title: 'Landed in Keflavik', startTime: '2026-03-10T09:00:00.000Z', at: [-22.6, 63.98], media: 'video/mp4' },
  { id: '3', title: 'Bought a map', startTime: '2026-03-11T09:00:00.000Z', at: [-21.9, 64.14], media: 'none' },
  { id: '4', title: 'Old print', startTime: '2026-03-12T09:00:00.000Z', at: [-20.12, 64.33], timeSource: 'ingest' },
  { id: '5', title: 'Home again', startTime: '2026-03-20T09:00:00.000Z', at: [13.4, 52.5] },
]);

const preview = (id: string) =>
  `https://memory.test/static/companion/00000000-0000-4000-9000-00000000000${id}?X-Amz-Expires=300&X-Amz-Signature=s1`;

let store: InMemoryStore;
let client: Client;
let close: () => Promise<void>;

beforeEach(async () => {
  vi.stubGlobal('fetch', memory.fetch);
  store = new InMemoryStore();
  const server = createAtlasMcpServer({
    store,
    connectors: {
      memory: new CiMemoryConnector('https://memory.test', '', 'operator-key'),
      openclaw: new OpenClawConnector(''),
      hermes: new HermesConnector(''),
    },
    viewerBaseUrl: 'http://viewer.test',
    apiBaseUrl: 'http://api.test/api',
    auth: { subject: 'user_alice', scopes: [], token: '' },
  });
  client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  close = async () => {
    await client.close();
    await server.close();
  };
});

afterEach(async () => {
  await close();
  vi.unstubAllGlobals();
});

async function call(name: string, args: Record<string, unknown>) {
  const { isError, content } = (await client.callTool({ name, arguments: args })) as { isError?: boolean; content: Array<{ text: string }> };
  return isError ? { refused: content[0]!.text } : JSON.parse(content[0]!.text);
}

it('memories become a story with their places, dates and captions, and Memory keeps a copy', async () => {
  const { storyId } = await call('atlas_create_story', { title: 'Iceland, March 2026' });
  const { memories } = await call('atlas_query_memory', { timeRange: { start: '2026-03-10', stop: '2026-03-18' } });
  await call('atlas_ingest_media', { storyId, sources: memories });
  await call('atlas_auto_compose', { storyId });
  const published = await call('atlas_publish_story', { storyId });

  const story = loadStory(await call('atlas_get_story', { storyId }));
  expect(story.scenes).toMatchObject([
    { title: 'Landed in Keflavik', time: '2026-03-10T09:00:00.000Z', camera: { location: { lat: 63.98, lon: -22.6 } } },
    { title: 'Old print', time: '2026-03-12T09:00:00.000Z', timeEstimated: true, camera: { location: { lat: 64.33, lon: -20.12 } } },
    { title: 'Whales off Husavik', time: '2026-03-18T15:00:00.000Z', camera: { location: { lat: 66.04, lon: -17.34 } } },
  ]);
  // Atlas plays a story without a clock from its first date to its last.
  expect(story.timeline).toBeUndefined();
  const media = story.scenes.map(({ mediaIds }) => story.media!.find(({ id }) => id === mediaIds![0])!);
  expect(media.map(({ kind, timeEstimated, sourceMemoryId }) => [kind, timeEstimated, sourceMemoryId])).toEqual([
    ['video', undefined, '2'],
    ['image', true, '4'],
    ['image', undefined, '1'],
  ]);
  // The preview is the picture of a video, and of a photo whose format the browser does not know.
  expect(media.map(({ thumbnailUri }) => thumbnailUri)).toEqual(['2', '4', '1'].map(preview));

  expect(published).toMatchObject({ visibility: 'unlisted', savedToMemory: true });
  expect(memory.saved.at(-1)!.variables.input).toMatchObject({
    title: 'Iceland, March 2026',
    metadata: { shareUrl: published.viewerUrl, story: { id: storyId, scenes: story.scenes } },
  });
});

it('an address keeps what the assistant says of it', async () => {
  const { storyId } = await call('atlas_create_story', { title: 'Trip' });
  const { media } = await call('atlas_ingest_media', {
    storyId,
    sources: [
      'https://example.test/a.jpg',
      { uri: 'https://example.test/b', kind: 'video', capturedAt: '2026-03-11', location: { lat: 64, lon: -21 }, caption: 'Geyser' },
    ],
    defaultLocation: { lat: 1, lon: 2 },
  });
  expect(media).toMatchObject([
    { kind: 'image', uri: 'https://example.test/a.jpg', location: { lat: 1, lon: 2 } },
    { kind: 'video', uri: 'https://example.test/b', location: { lat: 64, lon: -21 }, capturedAt: '2026-03-11', caption: 'Geyser' },
  ]);
});

describe('a time that some browser cannot read', () => {
  const wrong = 'March 11, around noon';
  it.each([
    ['atlas_add_scene', { title: 'Geyser', time: wrong }],
    ['atlas_set_timeline', { start: '2026-03-10', stop: wrong }],
    ['atlas_add_layer', { kind: 'geojson', availability: { start: wrong, stop: '2026-03-18' } }],
    ['atlas_ingest_media', { sources: [{ uri: 'https://example.test/a.jpg', capturedAt: wrong }] }],
  ])('is refused by %s, so the story still opens', async (tool, args) => {
    const { storyId } = await call('atlas_create_story', { title: 'Trip' });
    expect((await call(tool, { storyId, ...args })).refused).toMatch(/ISO-8601 time/);
    const story = await call('atlas_get_story', { storyId });
    expect(loadStory(story)).toMatchObject({ scenes: [], layers: [], media: [] });
    expect(story.timeline).toBeUndefined();
  });

  it('is refused for a search as well', async () => {
    const { refused } = await call('atlas_query_memory', { timeRange: { start: 'last summer', stop: '2026-09-01' } });
    expect(refused).toMatch(/ISO-8601 time/);
  });
});
