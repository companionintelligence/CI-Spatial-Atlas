/**
 * REST authorisation.
 *
 * Every case here signs a real token against a live JWKS (see jwks-harness.ts)
 * and drives the assembled Fastify app, so the auth preHandler, the 401 gate
 * and the per-story ownership checks are all exercised together.
 *
 * The three properties under test:
 *   1. public reads stay public (the viewer loads a shared story with no token);
 *   2. an unauthenticated write is a 401, never a silent `anonymous` success;
 *   3. an authenticated caller cannot touch somebody else's story.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadStory } from '@companion-atlas/story';
import type { FastifyInstance } from 'fastify';

import { buildApi } from '../src/api.js';
import { createConnectors } from '../src/connectors.js';
import { newObjectKey } from '../src/object-store.js';
import { ignoredIn, isAddMediaBody, isAddSceneBody } from '../src/request-bodies.js';
import { InMemoryStore } from '../src/store.js';
import { BODIES_WITH_MORE, PUBLISH_TEXTS, READABLE_BODIES, UNREADABLE_BODIES } from './bodies.js';
import { fakeObjectStore, type FakeObjectStore } from './fake-object-store.js';
import { startIssuer, type Issuer } from './jwks-harness.js';

let issuer: Issuer;
let store: InMemoryStore;
let objects: FakeObjectStore;
let app: FastifyInstance;

/** Authorization headers for the three callers used throughout. */
let alice: { authorization: string };
let mallory: { authorization: string };
let admin: { authorization: string };

beforeAll(async () => {
  issuer = await startIssuer();
  alice = { authorization: await issuer.bearer({ sub: 'user_alice' }) };
  mallory = { authorization: await issuer.bearer({ sub: 'user_mallory' }) };
  admin = { authorization: await issuer.bearer({ sub: 'user_admin', scope: '*' }) };
});

afterAll(async () => {
  await app?.close();
  await issuer.close();
});

beforeEach(async () => {
  await app?.close();
  store = new InMemoryStore();
  objects = fakeObjectStore();
  app = buildApi({
    store,
    connectors: createConnectors(),
    viewerBaseUrl: 'http://viewer.test',
    apiBaseUrl: 'http://api.test/api',
    objectStore: objects,
    logger: false,
  });
  await app.ready();
});

/** Seed a story directly so ownership is explicit. */
async function seed(owner: string | undefined, visibility: 'private' | 'unlisted' | 'public' = 'private') {
  return store.createStory({ title: 'Trip', access: { visibility, oidcSubject: owner } });
}

/** Every mutating route, as (label, method, path-suffix, body). */
const WRITES = [
  ['delete story', 'DELETE', '', undefined],
  ['ingest media', 'POST', '/media', { sources: ['https://example.test/a.jpg'] }],
  ['add scene', 'POST', '/scenes', { title: 'Scene 1' }],
  ['compose', 'POST', '/compose', {}],
  ['publish', 'POST', '/publish', { visibility: 'public' }],
] as const;

describe('public read paths stay open', () => {
  it('GET /healthz needs no token', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
  });

  it.each(['public', 'unlisted'] as const)(
    'GET /api/public/stories/:id serves a %s story with no token',
    async (visibility) => {
      const story = await seed('user_alice', visibility);
      const res = await app.inject({ method: 'GET', url: `/api/public/stories/${story.id}` });
      expect(res.statusCode).toBe(200);
      expect(res.json().id).toBe(story.id);
    },
  );

  it('GET /api/public/stories/:id refuses a private story to an anonymous caller', async () => {
    const story = await seed('user_alice', 'private');
    const res = await app.inject({ method: 'GET', url: `/api/public/stories/${story.id}` });
    expect(res.statusCode).toBe(403);
  });

  it('the owner can still read their own private story', async () => {
    const story = await seed('user_alice', 'private');
    const res = await app.inject({ method: 'GET', url: `/api/stories/${story.id}`, headers: alice });
    expect(res.statusCode).toBe(200);
  });

  it('a shared story leaves out the stop at home and the photo in it, except for its owner', async () => {
    const { id } = await store.createStory({
      title: 'Lisbon weekend',
      media: [{ id: 'm-home', kind: 'image', uri: 'https://example.test/sofa.jpg', location: { lat: 38.7213, lon: -9.1453 } }],
      scenes: [
        { id: 's-home', title: 'Leaving home', camera: { location: { lat: 38.7211, lon: -9.1456 } }, mediaIds: ['m-home'] },
        { id: 's-castle', title: 'Castle', camera: { location: { lat: 38.7139, lon: -9.1334 } } },
      ],
      access: { visibility: 'unlisted', oidcSubject: 'user_alice' },
    } as Parameters<typeof store.createStory>[0]);
    // What publishing keeps with it.
    await store.updateStory(id, { sharing: { places: [{ kind: 'home', lat: 38.7211, lon: -9.1456 }], putBack: [] } });

    for (const headers of [{}, mallory]) {
      const res = await app.inject({ method: 'GET', url: `/api/public/stories/${id}`, headers });
      expect(res.json()).toMatchObject({ media: [], scenes: [{ id: 's-castle' }] });
      expect(res.body).not.toMatch(/sofa|Leaving home|"sharing"|38\.721/);
    }
    const own = await app.inject({ method: 'GET', url: `/api/stories/${id}`, headers: alice });
    expect(own.json()).toMatchObject({ media: [{ id: 'm-home' }], scenes: [{ id: 's-home' }, { id: 's-castle' }] });
  });

  it('GET /api/stories tells a stranger about the public stories only', async () => {
    const hidden = [await seed('user_alice', 'private'), await seed('user_alice', 'unlisted')];
    const open = await seed('user_alice', 'public');
    const listed = async (headers = {}) =>
      (await app.inject({ method: 'GET', url: '/api/stories', headers })).json().map((s: { id: string }) => s.id).sort();

    expect(await listed()).toEqual([open.id]);
    expect(await listed(mallory)).toEqual([open.id]);
    expect(await listed(alice)).toEqual([...hidden, open].map((s) => s.id).sort());
    expect(await listed(admin)).toHaveLength(3);
  });

  it('GET /api/stories goes on after the story it is told', async () => {
    for (let i = 0; i < 3; i++) await seed('user_alice', 'public');
    const list = async (query = '') => (await app.inject({ method: 'GET', url: `/api/stories${query}` })).json();

    const [first, ...rest] = await list();
    const after = `after=${encodeURIComponent(`${first.updatedAt},${first.id}`)}`;
    expect(await list(`?${after}`)).toEqual(rest);
    // Asked for twice, or for nothing sensible, it is still a list and not a 500.
    expect(await list(`?${after}&${after}`)).toEqual(rest);
    expect(await list('?after=nonsense')).toEqual([first, ...rest]);
  });
});

describe('a shared story does not say whose account it is', () => {
  const PHOTO = { id: 'm1', kind: 'image' as const, uri: 'https://example.test/a.jpg', exif: { SerialNumber: '12345' } };

  it.each(['/api/public/stories/', '/api/stories/'])('GET %s:id', async (path) => {
    const story = await store.createStory({
      title: 'Trip',
      author: 'user_alice',
      media: [PHOTO],
      access: { visibility: 'unlisted', oidcSubject: 'user_alice' },
    });
    const read = async (headers = {}) => (await app.inject({ method: 'GET', url: path + story.id, headers })).body;

    for (const stranger of [await read(), await read(mallory)]) {
      expect(JSON.parse(stranger)).toMatchObject({ id: story.id, media: [{ id: 'm1', uri: PHOTO.uri }] });
      expect(stranger).not.toMatch(/user_alice|SerialNumber/);
    }
    expect(JSON.parse(await read(alice))).toMatchObject({ author: 'user_alice', media: [PHOTO] });
  });

  it('keeps a name that somebody chose to put on it', async () => {
    const { id } = await store.createStory({
      title: 'Trip',
      author: 'Alice Example',
      access: { visibility: 'public', oidcSubject: 'user_alice' },
    });
    const res = await app.inject({ method: 'GET', url: `/api/public/stories/${id}` });
    expect(res.json()).toMatchObject({ author: 'Alice Example', access: { visibility: 'public' } });
  });
});

describe('an unauthenticated write is a 401, not an anonymous success', () => {
  it('POST /api/stories without a token is 401 and creates nothing', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/stories', payload: { title: 'Mine' } });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toEqual({ error: 'unauthenticated' });
    expect(await store.listStories()).toHaveLength(0);
  });

  it('an unverifiable token is 401, same as none at all', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/stories',
      payload: { title: 'Mine' },
      headers: { authorization: 'Bearer forged.token.here' },
    });
    expect(res.statusCode).toBe(401);
  });

  it.each(WRITES)('%s is 401 without a token', async (_label, method, suffix, payload) => {
    const story = await seed('user_alice');
    const res = await app.inject({ method, url: `/api/stories/${story.id}${suffix}`, payload });
    expect(res.statusCode).toBe(401);
  });

  it('GET /api/jobs/:id is 401 without a token', async () => {
    const job = await store.enqueue('reconstruct');
    const res = await app.inject({ method: 'GET', url: `/api/jobs/${job.id}` });
    expect(res.statusCode).toBe(401);
  });

  it('a created story is owned by the verified subject', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/stories', payload: { title: 'Mine' }, headers: alice });
    expect(res.statusCode).toBe(201);
    expect(res.json().access).toMatchObject({ visibility: 'private', oidcSubject: 'user_alice' });
    expect(res.json().author).toBe('user_alice');
  });
});

describe('an authenticated caller cannot touch a story they do not own', () => {
  it.each(WRITES)('%s by a non-owner is 403', async (_label, method, suffix, payload) => {
    const story = await seed('user_alice');
    const res = await app.inject({
      method,
      url: `/api/stories/${story.id}${suffix}`,
      payload,
      headers: mallory,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({ error: 'forbidden' });
  });

  it.each(WRITES)('%s by the owner succeeds', async (_label, method, suffix, payload) => {
    const story = await seed('user_alice');
    const res = await app.inject({
      method,
      url: `/api/stories/${story.id}${suffix}`,
      payload,
      headers: alice,
    });
    expect(res.statusCode).toBeLessThan(300);
  });

  it.each(WRITES)('%s on a story that does not exist is 404, not 403', async (_label, method, suffix, payload) => {
    const res = await app.inject({ method, url: `/api/stories/story_nope${suffix}`, payload, headers: alice });
    expect(res.statusCode).toBe(404);
  });

  it('a non-owner cannot read a private story', async () => {
    const story = await seed('user_alice');
    const res = await app.inject({ method: 'GET', url: `/api/stories/${story.id}`, headers: mallory });
    expect(res.statusCode).toBe(403);
  });
});

describe('DELETE /api/stories/:id — previously unauthorised entirely', () => {
  it('survives an anonymous delete', async () => {
    const story = await seed('user_alice');
    expect((await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}` })).statusCode).toBe(401);
    expect(await store.getStory(story.id)).not.toBeNull();
  });

  it('survives a delete by another authenticated user', async () => {
    const story = await seed('user_alice');
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: mallory })).statusCode,
    ).toBe(403);
    expect(await store.getStory(story.id)).not.toBeNull();
  });

  it('is deleted by its owner', async () => {
    const story = await seed('user_alice');
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: alice })).statusCode,
    ).toBe(204);
    expect(await store.getStory(story.id)).toBeNull();
  });

  it('a public story is still not deletable by a stranger', async () => {
    // Readable by everyone must not imply writable by everyone.
    const story = await seed('user_alice', 'public');
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: mallory })).statusCode,
    ).toBe(403);
    expect(await store.getStory(story.id)).not.toBeNull();
  });
});

it.each(WRITES.slice(1))('%s answers 404 when the story is deleted in between', async (_label, method, path, payload) => {
  const story = await seed('user_alice');
  const read = store.getStory.bind(store);
  store.getStory = async (id) => {
    const found = await read(id);
    await store.deleteStory(id);
    return found;
  };
  const res = await app.inject({ method, url: `/api/stories/${story.id}${path}`, headers: alice, payload });
  expect(res.statusCode).toBe(404);
});

describe('deleting takes the uploads along', () => {
  /** A file of this person's in the object store, and its address. */
  async function uploaded(subject: string) {
    const key = newObjectKey(subject, 'image/jpeg');
    await objects.put(key, Buffer.from([1]), 'image/jpeg');
    return { key, uri: `http://api.test/api/media/o/${key}` };
  }
  const withPhotos = (owner: string, uris: string[]) =>
    store.createStory({
      title: 'Trip',
      media: uris.map((uri, i) => ({ id: `m${i}`, kind: 'image', uri })),
      access: { visibility: 'private', oidcSubject: owner },
    });

  it('of a story, but not one that is in another story too, or that is somebody else’s', async () => {
    const [only, shared, hers] = [await uploaded('user_alice'), await uploaded('user_alice'), await uploaded('user_mallory')];
    const story = await withPhotos('user_alice', [only.uri, shared.uri, hers.uri]);
    await withPhotos('user_alice', [shared.uri]);

    const res = await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: alice });
    expect(res.statusCode).toBe(204);
    expect(objects.keys().sort()).toEqual([shared.key, hers.key].sort());
  });

  it('of an account, with its stories, and nothing of anybody else', async () => {
    await uploaded('user_alice');
    const hers = await uploaded('user_mallory');
    const mine = await seed('user_alice', 'public');
    const theirs = await seed('user_mallory');

    expect((await app.inject({ method: 'DELETE', url: '/api/account' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'DELETE', url: '/api/account', headers: alice })).statusCode).toBe(204);
    expect(objects.keys()).toEqual([hers.key]);
    expect(await store.getStory(mine.id)).toBeNull();
    expect(await store.getStory(theirs.id)).not.toBeNull();
  });

  it('or keeps everything and says so, when the object store is down', async () => {
    const story = await withPhotos('user_alice', [(await uploaded('user_alice')).uri]);
    objects.failWith(new Error('connection refused'));

    for (const url of [`/api/stories/${story.id}`, '/api/account']) {
      const res = await app.inject({ method: 'DELETE', url, headers: alice });
      expect(res.statusCode).toBe(502);
      expect(res.json()).toMatchObject({ error: 'storage_unavailable' });
    }
    expect(await store.getStory(story.id)).not.toBeNull();
  });
});

describe('a body that is not what the route takes is a 400', () => {
  it.each([
    ['media', {}],
    ['media', { sources: 'https://example.test/a.jpg' }],
    ['media', { sources: [1] }],
    ...UNREADABLE_BODIES,
    ['scenes', {}],
    ['scenes', { title: ' ' }],
  ])('POST /api/stories/:id/%s with %j', async (route, payload) => {
    const story = await seed('user_alice');
    const res = await app.inject({ method: 'POST', url: `/api/stories/${story.id}/${route}`, payload, headers: alice });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: 'invalid_body' });
    expect(await store.getStory(story.id)).toEqual(story);
  });
});

it.each([
  ['sources', isAddMediaBody],
  ['mediaIds', isAddSceneBody],
])('a list of %s is read as far as the first wrong one, because each costs memory', (name, accepts) => {
  const list = Object.defineProperty([1, 2], 1, { get: () => { throw new Error('read on'); } });
  expect(accepts({ title: 'Geyser', [name]: list })).toBe(false);
});

it.each(BODIES_WITH_MORE)('POST /api/stories/%s with %j ignores %j, and says so', async (route, payload, ignored) => {
  const url = route ? `/api/stories/${(await seed('user_alice')).id}/${route}` : '/api/stories';
  const res = await app.inject({ method: 'POST', url, payload, headers: alice });
  expect([res.statusCode, res.json().ignored]).toEqual([201, ignored]);
});

it('names no more than twenty of them', () => {
  const many = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`x${i}`, 1]));
  expect(ignoredIn('scene', { title: 'Geyser', ...many }).ignored).toHaveLength(20);
  expect(ignoredIn('media', { sources: Array.from({ length: 50 }, () => ({ uri: 'https://example.test/a.jpg', lat: 1 })) }).ignored).toHaveLength(20);
});

it('what the routes take opens in the viewer', async () => {
  const story = await seed('user_alice');
  for (const [route, payload] of READABLE_BODIES) {
    const res = await app.inject({ method: 'POST', url: `/api/stories/${story.id}/${route}`, payload, headers: alice });
    expect(res.statusCode, `${route} ${JSON.stringify(payload)}`).toBeLessThan(300);
  }
  const shared = loadStory((await app.inject({ method: 'GET', url: `/api/public/stories/${story.id}` })).json());
  expect(shared.media).toMatchObject([
    { uri: 'https://example.test/a.jpg', location: { lat: 64, lon: -21 } },
    { uri: 'https://example.test/b.jpg', location: { lat: 65, lon: -18 }, capturedAt: '2026-03-11T09:00:00Z', caption: 'Geyser' },
    { uri: 'https://example.test/c.jpg' },
  ]);
  expect(shared.scenes).toHaveLength(5);
});

describe('composing', () => {
  it('makes a scene of each photo with a place, and no clock', async () => {
    const story = await seed('user_alice');
    const sources = [
      { uri: 'https://example.test/b.jpg', capturedAt: '2026-03-12', location: { lat: 65, lon: -18 } },
      { uri: 'https://example.test/a.jpg', capturedAt: '2026-03-11', location: { lat: 64, lon: -21 }, caption: 'Geyser' },
      'https://example.test/nowhere.jpg',
    ];
    await app.inject({ method: 'POST', url: `/api/stories/${story.id}/media`, payload: { sources }, headers: alice });
    const res = await app.inject({ method: 'POST', url: `/api/stories/${story.id}/compose`, headers: alice });
    expect(res.json()).toMatchObject({ scenes: [{ title: 'Geyser', time: '2026-03-11' }, { title: 'Stop 2', time: '2026-03-12' }] });
    expect(res.json()).not.toHaveProperty('timeline');
  });

  it('keeps the scenes that somebody wrote when no photo has a place', async () => {
    const story = await seed('user_alice');
    await app.inject({ method: 'POST', url: `/api/stories/${story.id}/scenes`, payload: { title: 'Arrival' }, headers: alice });
    const res = await app.inject({ method: 'POST', url: `/api/stories/${story.id}/compose`, headers: alice });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ scenes: [{ title: 'Arrival' }] });
  });
});

describe('ownerless stories and `*` scope', () => {
  it('a `*`-scoped subject may write a story it does not own', async () => {
    const story = await seed('user_alice');
    const res = await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: admin });
    expect(res.statusCode).toBe(204);
  });

  it('an ownerless story is not writable by an ordinary subject', async () => {
    const story = await seed(undefined);
    const res = await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: mallory });
    expect(res.statusCode).toBe(403);
  });

  it('an ownerless story is writable by `*`', async () => {
    const story = await seed(undefined);
    const res = await app.inject({ method: 'DELETE', url: `/api/stories/${story.id}`, headers: admin });
    expect(res.statusCode).toBe(204);
  });
});

describe('publish', () => {
  it('changes visibility without transferring ownership', async () => {
    const story = await seed('user_alice');
    const res = await app.inject({
      method: 'POST',
      url: `/api/stories/${story.id}/publish`,
      payload: { visibility: 'public' },
      headers: admin,
    });
    expect(res.statusCode).toBe(200);
    const after = await store.getStory(story.id);
    expect(after?.access).toMatchObject({ visibility: 'public', oidcSubject: 'user_alice' });
  });

  it.each(PUBLISH_TEXTS)('with the text %j answers %i', async (payload, status, answer) => {
    const story = await seed('user_alice');
    const headers = payload === undefined ? alice : { ...alice, 'content-type': 'text/plain;charset=UTF-8' };
    const res = await app.inject({ method: 'POST', url: `/api/stories/${story.id}/publish`, payload, headers });
    expect(res.statusCode).toBe(status);
    expect(res.json()).toMatchObject(answer);
  });

  it('an ownerless story adopts the publisher as its owner', async () => {
    const story = await seed(undefined);
    await app.inject({ method: 'POST', url: `/api/stories/${story.id}/publish`, payload: {}, headers: admin });
    expect((await store.getStory(story.id))?.access?.oidcSubject).toBe('user_admin');
  });

  it('publishing makes the story fetchable by the anonymous viewer', async () => {
    const story = await seed('user_alice');
    await app.inject({
      method: 'POST',
      url: `/api/stories/${story.id}/publish`,
      payload: { visibility: 'unlisted' },
      headers: alice,
    });
    const res = await app.inject({ method: 'GET', url: `/api/public/stories/${story.id}` });
    expect(res.statusCode).toBe(200);
  });
});

describe('jobs are scoped to their story', () => {
  it('a non-reader of the story cannot poll its job', async () => {
    const story = await seed('user_alice');
    const job = await store.enqueue('reconstruct', story.id);
    const res = await app.inject({ method: 'GET', url: `/api/jobs/${job.id}`, headers: mallory });
    expect(res.statusCode).toBe(403);
  });

  it('the owner can poll it', async () => {
    const story = await seed('user_alice');
    const job = await store.enqueue('reconstruct', story.id);
    const res = await app.inject({ method: 'GET', url: `/api/jobs/${job.id}`, headers: alice });
    expect(res.statusCode).toBe(200);
  });
});
