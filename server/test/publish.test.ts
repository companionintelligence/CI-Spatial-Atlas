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
/** A made-up second home, 270 km from the story. */
const PORTO_PLACE: FakeKnownPlace = { id: 'kp-porto', kind: 'home', coordinates: { lat: 41.1496, lng: -8.6109 } };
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
  options?: { memoryUrl?: string; story?: Partial<Story>; sharing?: Story['sharing'] },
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

const viaMcp: Publish = async (wanted, { memoryUrl = MEMORY, story = STORY, sharing } = {}) => {
  const services = deps(memoryUrl);
  const { id } = await services.store.createStory({ ...story, title: story.title ?? 'Trip' });
  if (sharing) await services.store.updateStory(id, { sharing });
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

/** The API and the Worker answer 502 when Memory did not say where home and work are and 403 to somebody else's story nobody checked. */
function answered(status: number, json: Record<string, unknown>): Answer {
  expect([200, 502, 403]).toContain(status);
  if (status === 200) return json as Answer;
  expect(json).toMatchObject({ error: status === 502 ? 'home_and_work_unknown' : 'not_checked_by_owner' });
  return { refused: json.message } as Answer;
}

const viaApi: Publish = async (wanted, { memoryUrl = MEMORY, story = STORY, sharing } = {}) => {
  const services = deps(memoryUrl);
  const { id } = await services.store.createStory({ ...story, title: story.title ?? 'Trip' });
  if (sharing) await services.store.updateStory(id, { sharing });
  const app = buildApi({ ...services, logger: false });
  const answer = await app.inject({ method: 'POST', url: `/api/stories/${id}/publish`, payload: wanted });
  await app.close();
  return { answer: answered(answer.statusCode, answer.json()), stored: (await services.store.getStory(id))! };
};

const viaWorker: Publish = async (wanted, { memoryUrl = MEMORY, story = STORY, sharing } = {}) => {
  const env = workerEnv({
    COMPANION_OIDC_ISSUER: undefined, ATLAS_ALLOW_DEV_AUTH: '1', ATLAS_VIEWER_BASE_URL: SITE, ATLAS_API_BASE_URL: `${SITE}/api`,
    CI_MEMORY_URL: memoryUrl, CI_MEMORY_API_KEY: 'operator-key', OPENCLAW_URL: 'https://openclaw.test', HERMES_URL: 'https://hermes.test',
  });
  const store = new D1Store(env.DB);
  const { id } = await store.createStory({ ...story, title: story.title ?? 'Trip' });
  if (sharing) await store.updateStory(id, { sharing });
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
    // Memory knows no home or work, so the story goes as it is. It keeps where it was checked.
    expect(stored.sharing).toEqual({ places: [], putBack: [], rev: 1, checked: { areas: ['640:-210'] } });
    expect(storyFor(ANONYMOUS, stored).media).toEqual(STORY.media);
  });

  it('leaves the photo at home out of the link and the copy in Memory and says so', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE, PORTO_PLACE, { id: 'kp-gym', kind: 'other', coordinates: { lat: 38.7139, lng: -9.1334 } }] });
    vi.stubGlobal('fetch', memory.fetch);
    const { answer, stored } = await publish({}, { story: AT_HOME });

    expect(answer).toMatchObject({
      visibility: 'unlisted',
      savedToMemory: true,
      leftOut: [{ key: 'm-home', kind: 'photo', place: 'home', title: 'Packing' }],
      leftOutNote: '1 photo at Home is left out.',
    });
    expect(answer).not.toHaveProperty('putBack');
    // Only the home near the story stays with it, not the one in Porto.
    expect(stored.sharing).toEqual({ places: [{ kind: 'home', ...HOME }], putBack: [], rev: 1, checked: { areas: ['387:-92'] } });
    // The owner keeps both photos. Everyone else and the copy in Memory get the café only.
    expect(stored.media.map(({ id }) => id)).toEqual(['m-home', 'm-cafe']);
    const shared = storyFor(ANONYMOUS, stored);
    expect(shared.media.map(({ id }) => id)).toEqual(['m-cafe']);
    expect(JSON.stringify(shared)).not.toMatch(/sofa|Packing|"sharing"|38\.721/);
    const copy = JSON.stringify(memory.saved[0]!.variables.input);
    expect(copy).toContain('cafe.jpg');
    expect(copy).not.toMatch(/sofa|Packing|"sharing"|38\.721/);
  });

  it('checks both the visit and picture when they straddle the sharing boundary', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    vi.stubGlobal('fetch', memory.fetch);
    const at = (metres: number) => ({ lat: HOME.lat + metres / 111195, lon: HOME.lon });
    const story = {
      ...AT_HOME,
      media: [
        { ...AT_HOME.media[0]!, id: 'capture-in', location: at(299) },
        { ...AT_HOME.media[0]!, id: 'capture-out', location: at(301) },
        AT_HOME.media[1]!,
      ],
      scenes: [
        { id: 'scene_stop_a', title: 'Visit A', camera: { location: at(301) }, mediaIds: ['capture-in'] },
        { id: 'scene_stop_b', title: 'Visit B', camera: { location: at(299) }, mediaIds: ['capture-out'] },
      ],
    };
    const { stored } = await publish({}, { story });
    const shared = storyFor(ANONYMOUS, stored);
    expect(stored.media).toHaveLength(3);
    expect(shared.scenes).toEqual([]);
    expect(shared.media.map(({ id }) => id)).toEqual(['m-cafe']);
    expect(JSON.stringify(memory.saved[0]!.variables.input)).not.toMatch(/sofa|Packing|Visit [AB]/);
  });

  it.each([
    ['refuses', async () => Response.json({ errors: [{ message: 'Forbidden resource' }] }), 'Companion Memory: Forbidden resource.'],
    ['is not there', async () => { throw new TypeError('fetch failed'); }, 'Companion Memory did not answer.'],
    ['never answers', (_url: string, { signal }: RequestInit) => new Promise((_, reject) => {
      signal?.addEventListener('abort', () => reject(signal.reason));
    }), 'Companion Memory did not answer.'],
    ['does not say where home and work are', async () => Response.json({ data: {} }), 'Companion Memory did not say where home and work are.'],
    ['knows a home without saying where it is', async () => Response.json({ data: { knownPlaces: [{ id: 'k', kind: 'home', coordinates: null }] } }),
      'Companion Memory did not say where home and work are.'],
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

  it('asks Memory about a story that places nothing and publishes it when Memory does not answer, saying what that means', async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit): Promise<Response> => { throw new TypeError('fetch failed'); });
    vi.stubGlobal('fetch', fetch);
    const { answer, stored } = await publish({}, { story: { ...STORY, media: [{ id: 'm1', kind: 'image', uri: 'https://example.test/a.jpg' }] } });
    expect(answer).toMatchObject({
      visibility: 'unlisted', savedToMemory: false, memoryError: 'Companion Memory did not answer.',
      leftOutNote: 'Atlas could not find out from Companion Memory where home and work are: Companion Memory did not answer. Whatever is added to the story with a place stays off the link until it can.',
    });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).query)).toContainEqual(expect.stringMatching(/knownPlaces/));
    expect(stored.sharing?.checked).toEqual({ areas: [] });
  });

  it('publishes without the check when the owner says so and says that it did', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ errors: [{ message: 'Unauthorized' }] }));
    const { answer, stored } = await publish({ homeAndWorkUnchecked: true }, { story: AT_HOME });
    expect(answer).toMatchObject({
      visibility: 'unlisted', homeAndWorkUnchecked: true,
      leftOutNote: 'Published without checking home and work. Atlas could not find out from Companion Memory where home and work are: Companion Memory: Unauthorized.',
    });
    expect(answer).not.toHaveProperty('leftOut');
    expect(storyFor(ANONYMOUS, stored).media.map(({ id }) => id)).toEqual(['m-home', 'm-cafe']);
  });

  it('asks only the owner\'s Memory: somebody else publishes with what was checked before, or not at all', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    vi.stubGlobal('fetch', memory.fetch);
    const theirs = { ...AT_HOME, author: 'alice', access: { visibility: 'private' as const, oidcSubject: 'alice' } };
    const never = await publish({ homeAndWorkUnchecked: true }, { story: theirs });
    expect(never.answer.refused).toMatch(/^Not published\. .* only the owner's Companion Memory can say where they are\. Nobody has checked this story yet\./);
    expect(never.stored.access).toEqual({ visibility: 'private', oidcSubject: 'alice' });
    expect(memory.asked).not.toContain('AtlasKnownPlaces');

    const before = { places: [{ kind: 'home' as const, ...HOME }], putBack: [], rev: 3, checked: { areas: ['387:-92'] } };
    const { answer, stored } = await publish({}, { story: theirs, sharing: before });
    expect(answer).toMatchObject({ visibility: 'unlisted', leftOut: [{ key: 'm-home' }] });
    expect(stored.access).toEqual({ visibility: 'unlisted', oidcSubject: 'alice' });
    expect(stored.sharing).toEqual({ ...before, rev: 4 });
    expect(memory.asked).not.toContain('AtlasKnownPlaces');
  });

  it('says that layers are shared as they are', async () => {
    vi.stubGlobal('fetch', fakeMemory().fetch);
    const { answer } = await publish({}, { story: { ...STORY, layers: [{ id: 'walk', kind: 'geojson', format: 'kml', uri: 'https://example.test/walk.kml' }] } });
    expect(answer.leftOutNote).toBe('The layer you added is shared as it is. Atlas does not check layers for home and work.');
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
  async function assistant(memory: { fetch: typeof globalThis.fetch | ReturnType<typeof fakeMemory>['fetch'] }, story: Partial<Story> & { title: string } = AT_HOME) {
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => memory.fetch(url, init));
    const services = deps(MEMORY);
    const { id } = await services.store.createStory(story);
    const server = createAtlasMcpServer({ ...services, auth: { subject: OWNER, scopes: ['*'], token: '' } });
    const client = new Client({ name: 'test', version: '0' });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const answer = (await client.callTool({ name, arguments: { storyId: id, ...args } })) as {
        isError?: boolean;
        content: Array<{ text: string }>;
      };
      const text = answer.content[0]!.text;
      return answer.isError ? { refused: text } : JSON.parse(text);
    };
    const publish = async (wanted: Record<string, unknown> = {}) => {
      const answer = await call('atlas_publish_story', wanted);
      expect(answer.refused).toBeUndefined();
      return answer;
    };
    const stored = async () => (await services.store.getStory(id))!;
    const shared = async () => storyFor(ANONYMOUS, await stored()).media.map(({ id: media }) => media);
    return { call, publish, shared, stored, close: async () => { await client.close(); await server.close(); } };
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

  it('knows home from where Memory guessed it is', async () => {
    const memory = fakeMemory([], { candidates: [{ kind: 'home', lat: HOME.lat, lng: HOME.lon }, { kind: 'other', lat: 38.7139, lng: -9.1334 }] });
    const { publish, shared, close } = await assistant(memory);
    expect(await publish()).toMatchObject({ leftOut: [{ key: 'm-home', place: 'home' }] });
    expect(await shared()).toEqual(['m-cafe']);
    expect(memory.asked).toContain('AtlasKnownPlaceCandidates');
    await close();
  });

  const AT_THE_DOOR = { uri: 'https://example.test/door.jpg', location: { lat: 38.7212, lon: -9.1455 }, capturedAt: '2026-06-07T19:00:00Z' };
  const mediaUris = (story: Story) => story.media.map(({ uri }) => uri);

  it('rechecks new journey stops when the owner adds days to an already shared story', async () => {
    const memory = fakeMemory([
      { id: '10', title: 'Front door', startTime: '2026-06-07T08:00:00Z', at: [HOME.lon, HOME.lat] },
      { id: '11', title: 'Coffee', startTime: '2026-06-07T09:00:00Z', at: [-9.1334, 38.7139] },
    ], { knownPlaces: [HOME_PLACE] });
    const { call, publish, stored, close } = await assistant(memory, { title: 'Weekend', author: OWNER, access: AT_HOME.access });
    try {
      await publish();
      const added = await call('atlas_add_journey', { timeRange: { start: '2026-06-07', stop: '2026-06-07' } });
      expect(added).toMatchObject({ added: 2, shared: { leftOut: [{ kind: 'stop', place: 'home' }] } });
      const owner = await stored();
      expect(owner.scenes).toHaveLength(2);
      const visible = storyFor(ANONYMOUS, owner);
      expect(visible.scenes.map(scene => scene.title)).toEqual(['Coffee']);
      expect(visible.media).toHaveLength(1);
      expect(JSON.stringify(visible)).not.toContain('Front door');
    } finally {
      await close();
    }
  });

  it('checks what is added to a story that placed nothing when it was published and leaves the photo at home out', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    const { call, publish, stored, close } = await assistant(memory, { title: 'Words first', author: OWNER, access: AT_HOME.access });
    expect(await publish()).not.toHaveProperty('leftOut');
    const added = await call('atlas_ingest_media', { sources: [AT_THE_DOOR, { uri: 'https://example.test/cafe.jpg', location: { lat: 38.7139, lon: -9.1334 } }] });
    expect(added.shared).toMatchObject({ leftOut: [{ kind: 'photo', place: 'home' }], leftOutNote: '1 photo at Home is left out.' });
    expect(mediaUris(storyFor(ANONYMOUS, await stored()))).toEqual(['https://example.test/cafe.jpg']);
    expect((await stored()).sharing?.places).toEqual([{ kind: 'home', ...HOME }]);
    await close();
  });

  it('keeps what was added where nobody checked off the link while Memory does not answer and shares it once Memory does', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    let down = false;
    const { call, publish, stored, close } = await assistant({
      fetch: async (url: string, init: RequestInit) => {
        if (down) throw new TypeError('fetch failed');
        return memory.fetch(url, init);
      },
    });
    await publish();
    down = true;
    const porto = { uri: 'https://example.test/ribeira.jpg', location: { lat: 41.1403, lon: -8.6110 }, capturedAt: '2026-06-06T12:00:00Z' };
    const added = await call('atlas_ingest_media', { sources: [porto] });
    expect(added.shared).toMatchObject({
      leftOut: [{ key: 'm-home' }],
      notChecked: [{ kind: 'photo' }],
      leftOutNote: '1 photo at Home is left out. 1 photo is not shared yet. Atlas has not checked it against home and work. Atlas could not find out from Companion Memory where home and work are: Companion Memory did not answer.',
    });
    expect(mediaUris(storyFor(ANONYMOUS, await stored()))).toEqual(['https://example.test/cafe.jpg']);

    down = false;
    const scene = await call('atlas_add_scene', { title: 'Ribeira', camera: { lat: 41.1403, lon: -8.611 } });
    expect(scene.shared).toEqual({ leftOut: [expect.objectContaining({ key: 'm-home' })], leftOutNote: '1 photo at Home is left out.' });
    expect(mediaUris(storyFor(ANONYMOUS, await stored()))).toEqual(['https://example.test/cafe.jpg', porto.uri]);
    await close();
  });

  it('keeps a stop that was put back on that stop when the story is composed again', async () => {
    const photo = (id: string, iso: string, lat: number, lon: number) => ({ id, kind: 'image' as const, uri: `https://example.test/${id}.jpg`, capturedAt: iso, location: { lat, lon } });
    const weekend = {
      ...AT_HOME,
      media: [photo('m-fri', '2026-06-05T08:00:00Z', 38.7213, -9.1453), photo('m-cafe', '2026-06-06T10:00:00Z', 38.7139, -9.1334), photo('m-sun', '2026-06-07T19:00:00Z', 38.7209, -9.1457)],
    };
    const { call, publish, stored, close } = await assistant(fakeMemory([], { knownPlaces: [HOME_PLACE] }), weekend);
    await call('atlas_auto_compose');
    const first = await publish();
    expect(first.leftOut.map(({ id, key }: { id: string; key: string }) => [id, key])).toEqual([['scene_auto_0', 'stop:m-fri'], ['scene_auto_2', 'stop:m-sun']]);
    await publish({ putBack: ['stop:m-fri'] });

    // A photo from Thursday night at home comes first now, so the stops are numbered again.
    await call('atlas_ingest_media', { sources: [{ ...AT_THE_DOOR, capturedAt: '2026-06-04T21:00:00Z' }] });
    const composedAgain = await call('atlas_auto_compose');
    expect(composedAgain.story.scenes.map(({ id }: { id: string }) => id)).toEqual(['scene_auto_0', 'scene_auto_1', 'scene_auto_2', 'scene_auto_3']);
    const copy = storyFor(ANONYMOUS, await stored());
    expect(copy.scenes.map(({ id, mediaIds }) => [id, mediaIds])).toEqual([['scene_auto_1', ['m-fri']], ['scene_auto_2', ['m-cafe']]]);
    expect(composedAgain.shared).toMatchObject({ putBack: [{ id: 'scene_auto_1', key: 'stop:m-fri' }] });
    await close();
  });

  it('does not open a story that was made private while it waited for Memory', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    let answer: () => void = () => {};
    const waiting = new Promise<void>((resolve) => { answer = resolve; });
    let asked: () => void = () => {};
    const askedNow = new Promise<void>((resolve) => { asked = resolve; });
    const { call, stored, close } = await assistant({
      fetch: async (url: string, init: RequestInit) => {
        if (String(init.body).includes('AtlasKnownPlaces')) { asked(); await waiting; }
        return memory.fetch(url, init);
      },
    });
    const slow = call('atlas_publish_story', { visibility: 'public' });
    await askedNow;
    expect(await call('atlas_publish_story', { visibility: 'private' })).toMatchObject({ visibility: 'private' });
    answer();
    expect((await slow).refused).toMatch(/^Not published\. The story was published or made private again while Atlas was checking home and work/);
    expect((await stored()).access?.visibility).toBe('private');
    await close();
  });
});

describe('asking Memory where home and work are', () => {
  it('gives each request ten seconds of its own and all of them together thirty', async () => {
    const memory = fakeMemory([], { knownPlaces: [HOME_PLACE] });
    const signals: (AbortSignal | null | undefined)[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => { signals.push(init.signal); return memory.fetch(url, init); });
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const answer = await new CiMemoryConnector(MEMORY, '', 'operator-key').privatePlaces({ ...AT_HOME, schema: 'companion.atlas/story@1', id: 's', createdAt: '2026-06-05T08:00:00Z', scenes: [] });
    expect(answer).toEqual({ places: [{ kind: 'home', ...HOME }] });
    // Known places, the guessed ones and one page of visits.
    expect(timeout.mock.calls.map(([ms]) => ms)).toEqual([30_000, 10_000, 10_000, 10_000]);
    expect(new Set(signals).size).toBe(3);
  });
});
