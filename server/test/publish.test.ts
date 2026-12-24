/** Publishing, which the MCP tool, the API and the Worker have to do alike and answer alike. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { buildApi } from '../src/api.js';
import { CiMemoryConnector, HermesConnector, OpenClawConnector } from '../src/connectors.js';
import { createAtlasMcpServer } from '../src/mcp.js';
import type { Story } from '../src/schema.js';
import { InMemoryStore } from '../src/store.js';
import { D1Store } from '../src/store-d1.js';
import worker from '../src/worker.js';
import { fakeMemory } from './fake-memory.js';
import { workerEnv } from './fake-worker-env.js';

const OWNER = 'dev-operator';
const MEMORY = 'https://memory.test/graphql';
const SITE = 'https://atlas.test';
const STORY = {
  title: 'Trip',
  author: OWNER,
  media: [{ id: 'm1', kind: 'image', uri: 'https://example.test/a.jpg', location: { lat: 64, lon: -21 } }],
  access: { visibility: 'private', oidcSubject: OWNER },
} satisfies Partial<Story>;

type Answer = Record<string, unknown> & { viewerUrl: string; storyJsonUrl: string };
/** Publish a new story on a server with these services, and give what it answers. */
type Publish = (wanted: Record<string, unknown>, memoryUrl?: string) => Promise<Answer>;

function deps(memoryUrl: string) {
  return {
    store: new InMemoryStore(),
    connectors: {
      memory: new CiMemoryConnector(memoryUrl, '', 'operator-key'),
      openclaw: new OpenClawConnector('https://openclaw.test'),
      hermes: new HermesConnector('https://hermes.test'),
    },
    viewerBaseUrl: SITE,
    apiBaseUrl: `${SITE}/api`,
  };
}

const viaMcp: Publish = async (wanted, memoryUrl = MEMORY) => {
  const services = deps(memoryUrl);
  const { id } = await services.store.createStory(STORY);
  const server = createAtlasMcpServer({ ...services, auth: { subject: OWNER, scopes: ['*'], token: '' } });
  const client = new Client({ name: 'test', version: '0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const answer = (await client.callTool({ name: 'atlas_publish_story', arguments: { storyId: id, ...wanted } })) as {
    isError?: boolean;
    content: Array<{ text: string }>;
  };
  await client.close();
  await server.close();
  expect(answer.isError).toBeFalsy();
  return JSON.parse(answer.content[0]!.text);
};

const viaApi: Publish = async (wanted, memoryUrl = MEMORY) => {
  const services = deps(memoryUrl);
  const { id } = await services.store.createStory(STORY);
  const app = buildApi({ ...services, logger: false });
  const answer = await app.inject({ method: 'POST', url: `/api/stories/${id}/publish`, payload: wanted });
  await app.close();
  expect(answer.statusCode).toBe(200);
  return answer.json();
};

const viaWorker: Publish = async (wanted, memoryUrl = MEMORY) => {
  const env = workerEnv({
    COMPANION_OIDC_ISSUER: undefined, ATLAS_ALLOW_DEV_AUTH: '1', ATLAS_VIEWER_BASE_URL: SITE, ATLAS_API_BASE_URL: `${SITE}/api`,
    CI_MEMORY_URL: memoryUrl, CI_MEMORY_API_KEY: 'operator-key', OPENCLAW_URL: 'https://openclaw.test', HERMES_URL: 'https://hermes.test',
  });
  const { id } = await new D1Store(env.DB).createStory(STORY);
  const headers = { 'content-type': 'application/json' };
  const answer = await worker.fetch(new Request(`${SITE}/api/stories/${id}/publish`, { method: 'POST', headers, body: JSON.stringify(wanted) }), env);
  expect(answer.status).toBe(200);
  return answer.json();
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe.each([
  ['the MCP tool', viaMcp],
  ['the API', viaApi],
  ['the Worker', viaWorker],
])('%s', (_name, publish) => {
  it('answers with the links and saves the story to Memory, without the account id of its owner', async () => {
    const memory = fakeMemory();
    vi.stubGlobal('fetch', memory.fetch);
    const answer = await publish({ visibility: 'public' });

    const storyJsonUrl = expect.stringMatching(/^https:\/\/atlas\.test\/api\/public\/stories\/story_/);
    expect(answer).toEqual({
      viewerUrl: `${SITE}/?story=${encodeURIComponent(answer.storyJsonUrl)}`, storyJsonUrl, visibility: 'public', savedToMemory: true,
    });
    expect(memory.saved).toHaveLength(1);
    const { headers, variables } = memory.saved[0]!;
    expect(headers).toMatchObject({ 'x-api-key': 'operator-key' });
    expect(variables.input).toMatchObject({
      title: 'Trip',
      sharingLevel: 'private',
      metadata: { shareUrl: answer.viewerUrl, story: { title: 'Trip', media: STORY.media, access: { visibility: 'public' } } },
    });
    expect(JSON.stringify(variables.input)).not.toContain(OWNER);
  });

  it.each([
    ['refuses', async () => Response.json({ errors: [{ message: 'Forbidden resource' }] }), 'Companion Memory: Forbidden resource'],
    ['is not there', async () => { throw new TypeError('fetch failed'); }, 'Companion Memory did not answer.'],
    ['never answers', (_url: string, { signal }: RequestInit) => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    }), 'Companion Memory did not answer.'],
  ])('publishes when Memory %s, and says that there is no copy', async (_what, fetch, memoryError) => {
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const soon = new AbortController();
      setTimeout(() => soon.abort(), 5);
      return soon.signal;
    });
    expect(await publish({})).toMatchObject({ visibility: 'unlisted', savedToMemory: false, memoryError });
  });

  it('says so when the server has no Memory, and when it cannot send the link to somebody', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect(await publish({ notify: 'anna' }, '')).toMatchObject({
      savedToMemory: false, memoryError: 'This server is not connected to a Companion Memory.', notified: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});
