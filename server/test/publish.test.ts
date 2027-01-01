/** Publishing, which the MCP tool, the API and the Worker have to do alike and answer alike. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { buildApi } from '../src/api.js';
import { ANONYMOUS } from '../src/auth.js';
import { CiMemoryConnector, HermesConnector, OpenClawConnector } from '../src/connectors.js';
import { createAtlasMcpServer } from '../src/mcp.js';
import type { Story } from '../src/schema.js';
import { InMemoryStore } from '../src/store.js';
import { D1Store } from '../src/store-d1.js';
import { storyFor } from '../src/story-view.js';
import worker from '../src/worker.js';
import { fakeMemory, type FakeKnownPlace } from './fake-memory.js';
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

/** A made-up home in Lisbon, a photo taken in it and one from a café a kilometre away. */
const HOME = { lat: 38.7211, lon: -9.1456 };
const HOME_PLACE: FakeKnownPlace = { id: 'kp-home', kind: 'home', coordinates: { lat: HOME.lat, lng: HOME.lon } };
const AT_HOME = {
  title: 'Lisbon weekend',
  author: OWNER,
  media: [
    { id: 'm-home', kind: 'image', uri: 'https://example.test/sofa.jpg', caption: 'Packing', location: { lat: 38.7213, lon: -9.1453 } },
    { id: 'm-cafe', kind: 'image', uri: 'https://example.test/cafe.jpg', caption: 'Coffee', location: { lat: 38.7139, lon: -9.1334 } },
  ],
  access: { visibility: 'private', oidcSubject: OWNER },
} satisfies Partial<Story>;

type Answer = Record<string, unknown> & { viewerUrl: string; storyJsonUrl: string; refused?: string };
/** Publish a new story on a server with these services and give what it answers and what it keeps. */
type Publish = (
  wanted: Record<string, unknown>,
  options?: { memoryUrl?: string; story?: Partial<Story> },
) => Promise<{ answer: Answer; stored: Story }>;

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

const viaMcp: Publish = async (wanted, { memoryUrl = MEMORY, story = STORY } = {}) => {
  const services = deps(memoryUrl);
  const { id } = await services.store.createStory({ ...story, title: story.title ?? 'Trip' });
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
  const stored = (await services.store.getStory(id))!;
  const text = answer.content[0]!.text;
  return { answer: answer.isError ? { refused: text } as Answer : JSON.parse(text), stored };
};

/** The API and the Worker answer 502 when Memory did not say where home and work are. */
function answered(status: number, json: Record<string, unknown>): Answer {
  expect([200, 502]).toContain(status);
  if (status === 200) return json as Answer;
  expect(json).toMatchObject({ error: 'home_and_work_unknown' });
  return { refused: json.message } as Answer;
}

const viaApi: Publish = async (wanted, { memoryUrl = MEMORY, story = STORY } = {}) => {
  const services = deps(memoryUrl);
  const { id } = await services.store.createStory({ ...story, title: story.title ?? 'Trip' });
  const app = buildApi({ ...services, logger: false });
  const answer = await app.inject({ method: 'POST', url: `/api/stories/${id}/publish`, payload: wanted });
  await app.close();
  return { answer: answered(answer.statusCode, answer.json()), stored: (await services.store.getStory(id))! };
};

const viaWorker: Publish = async (wanted, { memoryUrl = MEMORY, story = STORY } = {}) => {
  const env = workerEnv({
    COMPANION_OIDC_ISSUER: undefined, ATLAS_ALLOW_DEV_AUTH: '1', ATLAS_VIEWER_BASE_URL: SITE, ATLAS_API_BASE_URL: `${SITE}/api`,
    CI_MEMORY_URL: memoryUrl, CI_MEMORY_API_KEY: 'operator-key', OPENCLAW_URL: 'https://openclaw.test', HERMES_URL: 'https://hermes.test',
  });
  const store = new D1Store(env.DB);
  const { id } = await store.createStory({ ...story, title: story.title ?? 'Trip' });
  const headers = { 'content-type': 'application/json' };
  const answer = await worker.fetch(new Request(`${SITE}/api/stories/${id}/publish`, { method: 'POST', headers, body: JSON.stringify(wanted) }), env);
  return { answer: answered(answer.status, await answer.json()), stored: (await store.getStory(id))! };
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
    const { answer, stored } = await publish({ visibility: 'public' });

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
    // Memory knows no home or work, so the story goes as it is and keeps nothing about them.
    expect(stored.sharing).toBeUndefined();
    expect(storyFor(ANONYMOUS, stored).media).toEqual(STORY.media);
  });

  it('leaves the photo at home out of the link and the copy in Memory and says so', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE, { id: 'kp-gym', kind: 'other', coordinates: { lat: 38.7139, lon: -9.1334 } }] });
    vi.stubGlobal('fetch', memory.fetch);
    const { answer, stored } = await publish({}, { story: AT_HOME });

    expect(answer).toMatchObject({
      visibility: 'unlisted',
      savedToMemory: true,
      leftOut: [{ key: 'm-home', kind: 'photo', place: 'home', title: 'Packing' }],
      leftOutNote: '1 photo at Home is left out.',
    });
    expect(answer).not.toHaveProperty('putBack');
    expect(stored.sharing).toEqual({ places: [{ kind: 'home', ...HOME }], putBack: [] });
    // The owner keeps both photos. Everyone else and the copy in Memory get the café only.
    expect(stored.media.map(({ id }) => id)).toEqual(['m-home', 'm-cafe']);
    const shared = storyFor(ANONYMOUS, stored);
    expect(shared.media.map(({ id }) => id)).toEqual(['m-cafe']);
    expect(JSON.stringify(shared)).not.toMatch(/sofa|Packing|"sharing"|38\.721/);
    const copy = JSON.stringify(memory.saved[0]!.variables.input);
    expect(copy).toContain('cafe.jpg');
    expect(copy).not.toMatch(/sofa|Packing|"sharing"|38\.721/);
  });

  it.each([
    ['refuses', async () => Response.json({ errors: [{ message: 'Forbidden resource' }] }), 'Companion Memory: Forbidden resource.'],
    ['is not there', async () => { throw new TypeError('fetch failed'); }, 'Companion Memory did not answer.'],
    ['never answers', (_url: string, { signal }: RequestInit) => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    }), 'Companion Memory did not answer.'],
    ['does not say where home and work are', async () => Response.json({ data: {} }), 'Companion Memory did not say where home and work are.'],
  ])('does not publish when Memory %s and says why', async (_what, fetch, reason) => {
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const soon = new AbortController();
      setTimeout(() => soon.abort(), 5);
      return soon.signal;
    });
    const { answer, stored } = await publish({ visibility: 'public' });
    expect(answer.refused).toMatch(/^Not published\. Atlas leaves stops near home and work out of what it shares/);
    expect(answer.refused).toContain(reason);
    expect(stored.access).toEqual({ visibility: 'private', oidcSubject: OWNER });
  });

  it.each([
    ['refuses', async () => Response.json({ errors: [{ message: 'Forbidden resource' }] }), 'Companion Memory: Forbidden resource'],
    ['is not there', async () => { throw new TypeError('fetch failed'); }, 'Companion Memory did not answer.'],
  ])('publishes when Memory knows where home is but %s to keep the copy and says that there is no copy', async (_what, save, memoryError) => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => (/AtlasKnownPlaces|AtlasPrivateVisits/.test(String(init.body)) ? memory.fetch(url, init) : save()));
    const { answer } = await publish({}, { story: AT_HOME });
    expect(answer).toMatchObject({ visibility: 'unlisted', leftOut: [{ key: 'm-home' }], savedToMemory: false, memoryError });
  });

  it('publishes a story that places nothing without asking Memory about home', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => { throw new TypeError('fetch failed'); });
    vi.stubGlobal('fetch', fetch);
    const { answer } = await publish({}, { story: { ...STORY, media: [{ id: 'm1', kind: 'image', uri: 'https://example.test/a.jpg' }] } });
    expect(answer).toMatchObject({ visibility: 'unlisted', savedToMemory: false, memoryError: 'Companion Memory did not answer.' });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).query)).not.toContainEqual(expect.stringMatching(/knownPlaces/));
  });

  it('makes a story private again when Memory is not there', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('fetch failed'); });
    const { answer, stored } = await publish({ visibility: 'private' }, { story: AT_HOME });
    expect(answer).toMatchObject({ visibility: 'private', savedToMemory: false });
    expect(stored.access?.visibility).toBe('private');
  });

  it('says so when the server has no Memory, and when it cannot send the link to somebody', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    expect((await publish({ notify: 'anna' }, { memoryUrl: '' })).answer).toMatchObject({
      savedToMemory: false, memoryError: 'This server is not connected to a Companion Memory.', notified: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('the MCP tool', () => {
  /** One server, so that a story can be published more than once. */
  async function assistant(memory: ReturnType<typeof fakeMemory>) {
    vi.stubGlobal('fetch', memory.fetch);
    const services = deps(MEMORY);
    const { id } = await services.store.createStory(AT_HOME);
    const server = createAtlasMcpServer({ ...services, auth: { subject: OWNER, scopes: ['*'], token: '' } });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const publish = async (wanted: Record<string, unknown> = {}) => {
      const answer = (await client.callTool({ name: 'atlas_publish_story', arguments: { storyId: id, ...wanted } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      expect(answer.isError).toBeFalsy();
      return JSON.parse(answer.content[0]!.text);
    };
    const shared = async () => storyFor(ANONYMOUS, (await services.store.getStory(id))!).media.map(({ id: media }) => media);
    return { publish, shared, close: async () => { await client.close(); await server.close(); } };
  }

  it('puts back what the owner chose and keeps that choice until they change it', async () => {
    const { publish, shared, close } = await assistant(fakeMemory([], { knownPlaces: [HOME_PLACE] }));

    expect(await publish({ putBack: ['m-home'] })).toMatchObject({
      putBack: [{ key: 'm-home', kind: 'photo', place: 'home' }],
      leftOutNote: '1 photo at Home is put back.',
    });
    expect(await shared()).toEqual(['m-home', 'm-cafe']);

    // Published again without saying, it stays put back.
    const again = await publish({ visibility: 'public' });
    expect(again).toMatchObject({ visibility: 'public', putBack: [{ key: 'm-home' }] });
    expect(again).not.toHaveProperty('leftOut');
    expect(await shared()).toEqual(['m-home', 'm-cafe']);

    // An empty list leaves it out again.
    expect(await publish({ putBack: [] })).toMatchObject({ leftOut: [{ key: 'm-home' }] });
    expect(await shared()).toEqual(['m-cafe']);
    await close();
  });

  it('knows home from the Google Timeline visits named Home and only from those', async () => {
    const visit = (id: string, title: string, at: [number, number], sourceSystem = 'google_timeline') =>
      ({ id, title, startTime: '2026-11-07T08:00:00.000Z', at, media: 'none' as const, eventType: 'visit', sourceSystem });
    const memory = fakeMemory([
      visit('v1', 'Home', [HOME.lon, HOME.lat]),
      // Memory also finds these when it looks for Home and neither is the home.
      visit('v2', 'Home office supplies', [-9.1334, 38.7139]),
      visit('v3', 'Home', [-9.1334, 38.7139], 'phone_location'),
    ]);
    const { publish, shared, close } = await assistant(memory);

    expect(await publish()).toMatchObject({ leftOut: [{ key: 'm-home', place: 'home' }] });
    expect(await shared()).toEqual(['m-cafe']);
    expect(memory.visitSearches).toHaveLength(1);
    await close();
  });
});
