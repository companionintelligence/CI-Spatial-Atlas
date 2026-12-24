/**
 * Tool calls that an assistant sends together.
 *
 * The SDK starts each call without waiting for the one before. So a tool that
 * reads the story and later writes back what it read would undo what the other
 * call did in between, and an id made from the clock would be there twice.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { createConnectors } from '../src/connectors.js';
import { createAtlasMcpServer } from '../src/mcp.js';
import type { MediaItem } from '../src/schema.js';
import { InMemoryStore } from '../src/store.js';

const DAY = { start: '2026-03-10T00:00:00Z', stop: '2026-03-11T00:00:00Z' };
const PHOTO: MediaItem = { id: 'm1', kind: 'image', uri: 'https://example.test/a.jpg', location: { lat: 64, lon: -21 } };

let client: Client;
let store: InMemoryStore;
let storyId: string;
const open: Array<() => Promise<void>> = [];

beforeEach(async () => {
  // All of it happens within one millisecond, as it can on a fast computer.
  vi.useFakeTimers({ toFake: ['Date'] });
  store = new InMemoryStore();
  const server = createAtlasMcpServer({
    store,
    connectors: createConnectors(),
    viewerBaseUrl: 'http://viewer.test',
    apiBaseUrl: 'http://api.test/api',
    auth: { subject: 'user_alice', scopes: [], token: 'tok-alice' },
  });
  client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  open.push(() => client.close(), () => server.close());
  ({ id: storyId } = await store.createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } }));
});

afterEach(async () => {
  for (const close of open.splice(0)) await close();
  vi.useRealTimers();
});

const together = (...calls: Array<[tool: string, args: Record<string, unknown>]>) =>
  Promise.all(
    calls.map(async ([name, args]) => {
      const { content } = (await client.callTool({ name, arguments: { storyId, ...args } })) as { content: Array<{ text: string }> };
      return JSON.parse(content[0].text);
    }),
  );

const story = async () => (await store.getStory(storyId))!;

it('two layers are both kept, each under the id that its call was told', async () => {
  const [route, harbors] = await together(
    ['atlas_add_layer', { kind: 'geojson', name: 'Route' }],
    ['atlas_add_layer', { kind: 'geojson', name: 'Harbors' }],
  );
  expect(route.layerId).not.toBe(harbors.layerId);
  expect((await story()).layers).toMatchObject([
    { id: route.layerId, name: 'Route' },
    { id: harbors.layerId, name: 'Harbors' },
  ]);
});

it('photos have an id each, which leads to that photo', async () => {
  const photos = ['a', 'b', 'c'].map((name) => `https://example.test/${name}.jpg`);
  const added = await together(
    ['atlas_ingest_media', { sources: photos.slice(0, 2) }],
    ['atlas_ingest_media', { sources: photos.slice(2) }],
  );
  const { media } = await story();
  const byId = new Map(media.map((item) => [item.id, item.uri]));
  expect(added.flatMap(({ mediaIds }) => mediaIds.map((id: string) => byId.get(id)))).toEqual(photos);
});

it('two changes to the playback clock are both kept', async () => {
  await together(['atlas_set_timeline', { ...DAY, loop: true }], ['atlas_set_timeline', { ...DAY, multiplier: 60 }]);
  expect((await story()).timeline).toEqual({ ...DAY, loop: true, multiplier: 60 });
});

it('composing scenes from photos without a date leaves the playback clock alone', async () => {
  await store.addMedia(storyId, [PHOTO]);
  await together(['atlas_set_timeline', DAY], ['atlas_auto_compose', {}]);
  expect(await story()).toMatchObject({ timeline: DAY, scenes: [{ mediaIds: ['m1'] }] });
});

it.each([
  ['atlas_ingest_media', { sources: ['https://example.test/b.jpg'], reconstruct: 'auto' }],
  ['atlas_add_scene', { title: 'Arrival' }],
  ['atlas_set_timeline', DAY],
  ['atlas_add_layer', { kind: 'geojson' }],
  ['atlas_auto_compose', {}],
  ['atlas_publish_story', {}],
])('%s does not claim to have changed a story that was deleted in between', async (name, args) => {
  await store.addMedia(storyId, [PHOTO]);
  const found = await story();
  // The tool still finds the story, and then somebody deletes it in the app.
  vi.spyOn(store, 'getStory').mockImplementationOnce(async () => {
    await store.deleteStory(storyId);
    return found;
  });
  expect(await client.callTool({ name, arguments: { storyId, ...args } })).toMatchObject({
    isError: true,
    content: [{ text: `No such story: ${storyId}` }],
  });
});
