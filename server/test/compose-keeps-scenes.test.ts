/**
 * Auto-compose must never cost an author their writing: it owns the scenes it
 * generated and nothing else, through both the REST route and the MCP tool.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { buildApi } from '../src/api.js';
import { createConnectors } from '../src/connectors.js';
import { createAtlasMcpServer } from '../src/mcp.js';
import { InMemoryStore } from '../src/store.js';
import type { MediaItem, Scene } from '../src/schema.js';
import { startIssuer, type Issuer } from './jwks-harness.js';

let issuer: Issuer;
let store: InMemoryStore;
let app: FastifyInstance;
let alice: { authorization: string };

beforeAll(async () => {
  issuer = await startIssuer();
  alice = { authorization: await issuer.bearer({ sub: 'user_alice' }) };
});

afterAll(async () => {
  await app?.close();
  await issuer.close();
});

beforeEach(async () => {
  await app?.close();
  store = new InMemoryStore();
  app = buildApi({
    store,
    connectors: createConnectors(),
    viewerBaseUrl: 'http://viewer.test',
    apiBaseUrl: 'http://api.test/api',
    logger: false,
  });
  await app.ready();
});

const written = (id: string, extra: Partial<Scene> = {}): Scene => ({ id, title: `Written ${id}`, ...extra });
const photo = (id: string, capturedAt: string, located = true): MediaItem => ({
  id, kind: 'image', uri: `https://example.test/${id}.jpg`, capturedAt, caption: `Photo ${id}`,
  ...(located ? { location: { lat: 35, lon: 135 } } : {}),
});

async function seed(scenes: Scene[], media: MediaItem[] = []) {
  const story = await store.createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
  await store.addMedia(story.id, media);
  for (const s of scenes) await store.addScene(story.id, s);
  return story.id;
}

async function composeOverRest(id: string) {
  const res = await app.inject({ method: 'POST', url: `/api/stories/${id}/compose`, headers: alice });
  expect(res.statusCode).toBe(200);
  return (await store.getStory(id))!;
}

async function toolOverMcp(name: string, args: Record<string, unknown>) {
  const server = createAtlasMcpServer({
    store,
    connectors: createConnectors(),
    viewerBaseUrl: 'http://viewer.test',
    apiBaseUrl: 'http://api.test/api',
    auth: { subject: 'user_alice', scopes: [], token: 'test' },
  });
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const res = (await client.callTool({ name, arguments: args })) as { isError?: boolean };
  await client.close();
  await server.close();
  return res.isError === true;
}

async function composeOverMcp(id: string) {
  const isError = await toolOverMcp('atlas_auto_compose', { storyId: id });
  return { isError, story: (await store.getStory(id))! };
}

describe('POST /api/stories/:id/compose', () => {
  it('leaves hand-written scenes alone when no media has a location', async () => {
    const id = await seed([written('a'), written('b')], [photo('p1', '2026-01-02T00:00:00Z', false)]);
    const story = await composeOverRest(id);
    expect(story.scenes.map((s) => s.id)).toEqual(['a', 'b']);
  });

  it('adds scenes for located media after the hand-written ones', async () => {
    const id = await seed([written('a')], [photo('late', '2026-01-03T00:00:00Z'), photo('early', '2026-01-02T00:00:00Z')]);
    const story = await composeOverRest(id);
    expect(story.scenes.map((s) => s.title)).toEqual(['Written a', 'Photo early', 'Photo late']);
  });

  it('can be run again without duplicating or moving anything', async () => {
    const id = await seed([written('intro')], [photo('p1', '2026-01-02T00:00:00Z')]);
    await composeOverRest(id);
    await store.addScene(id, written('outro'));
    const story = await composeOverRest(id);
    expect(story.scenes.map((s) => s.title)).toEqual(['Written intro', 'Photo p1', 'Written outro']);
  });

  it('does not add a second scene for media a hand-written scene already uses', async () => {
    const id = await seed([written('a', { mediaIds: ['p1'] })], [photo('p1', '2026-01-02T00:00:00Z')]);
    const story = await composeOverRest(id);
    expect(story.scenes.map((s) => s.id)).toEqual(['a']);
    // Without a view that photo would be nowhere on the map.
    expect(story.scenes[0]!.camera).toMatchObject({ location: { lat: 35, lon: 135 } });
  });

  it('leaves the view of a hand-written scene as it is', async () => {
    const camera = { location: { lat: 1, lon: 2 }, range: 12_000 };
    const id = await seed([written('a', { mediaIds: ['p1'], camera }), written('b')], [photo('p1', '2026-01-02T00:00:00Z')]);
    expect((await composeOverRest(id)).scenes).toEqual([written('a', { mediaIds: ['p1'], camera }), written('b')]);
  });
});

describe('a new scene that names media but no camera', () => {
  const media = [photo('nowhere', '2026-01-01T00:00:00Z', false), photo('p1', '2026-01-02T00:00:00Z')];
  const mediaIds = ['nowhere', 'p1'];
  const camera = { location: { lat: 35, lon: 135 } };

  it('has its view where the first of them is that has a place', async () => {
    const id = await seed([], media);
    const res = await app.inject({ method: 'POST', url: `/api/stories/${id}/scenes`, headers: alice, payload: { title: 'Temple', mediaIds } });
    expect(res.json()).toMatchObject({ title: 'Temple', camera });
    const bare = await app.inject({ method: 'POST', url: `/api/stories/${id}/scenes`, headers: alice, payload: { title: 'A word before', mediaIds: ['nowhere'] } });
    expect(bare.json()).not.toHaveProperty('camera');
  });

  it('has it through an assistant too', async () => {
    const id = await seed([], media);
    await toolOverMcp('atlas_add_scene', { storyId: id, title: 'Temple', mediaIds });
    await toolOverMcp('atlas_add_scene', { storyId: id, title: 'From afar', mediaIds, camera: { lat: 1, lon: 2 } });
    expect((await store.getStory(id))!.scenes).toMatchObject([{ camera }, { camera: { location: { lat: 1, lon: 2 } } }]);
  });
});

describe('atlas_auto_compose', () => {
  it('keeps hand-written scenes and the clock', async () => {
    const id = await seed(
      [written('a', { time: '2026-01-01T00:00:00Z' })],
      [photo('p1', '2026-01-02T00:00:00Z'), photo('p2', '2026-01-03T00:00:00Z')],
    );
    const timeline = { start: '2025-12-31', stop: '2026-02-01', multiplier: 60, loop: false };
    await store.updateStory(id, { timeline });
    const { isError, story } = await composeOverMcp(id);
    expect(isError).toBe(false);
    expect(story.scenes.map((s) => s.title)).toEqual(['Written a', 'Photo p1', 'Photo p2']);
    expect(story.timeline).toEqual(timeline);
  });

  it('still refuses when nothing is located, without touching the story', async () => {
    const id = await seed([written('a')]);
    const { isError, story } = await composeOverMcp(id);
    expect(isError).toBe(true);
    expect(story.scenes.map((s) => s.id)).toEqual(['a']);
  });
});
