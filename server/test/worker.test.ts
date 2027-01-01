/**
 * The Cloudflare Worker, called the way Cloudflare calls it.
 *
 * It shares its rules with the container's API (api-authz, media-authz), so what
 * is proved here is what only the Worker does: reading its settings from
 * bindings, D1 and R2, the limits, the headers, and the not-found answer.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadStory } from '@companion-atlas/story';

import app, { type Env } from '../src/worker.js';
import { subjectPrefix } from '../src/object-store.js';
import type { Story } from '../src/schema.js';
import { D1Store } from '../src/store-d1.js';
import { BODIES_WITH_MORE, PUBLISH_TEXTS, READABLE_BODIES, UNREADABLE_BODIES } from './bodies.js';
import { DEPLOYED_VARS, fakeD1, fakeR2, NOT_FOUND_HANDLING, RATE_LIMITS, workerEnv } from './fake-worker-env.js';
import { startIssuer, type Issuer } from './jwks-harness.js';

const SITE = 'https://atlas.ci.computer';
const VERIFIER = 'v'.repeat(43);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

let issuer: Issuer;
let alice: { authorization: string };
let mallory: { authorization: string };

beforeAll(async () => {
  issuer = await startIssuer();
  alice = { authorization: await issuer.bearer({ sub: 'user_alice' }) };
  mallory = { authorization: await issuer.bearer({ sub: 'user_mallory' }) };
});

afterAll(() => issuer.close());

afterEach(() => vi.unstubAllGlobals());

/** A deployment that trusts the test issuer. */
const deployment = (settings: Partial<Env> = {}) => workerEnv({ COMPANION_OIDC_ISSUER: issuer.issuer, ...settings });

const call = async (env: Env, path: string, init: RequestInit = {}) => app.fetch(new Request(SITE + path, init), env);

const post = (body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

const upload = (headers: Record<string, string>, body = JPEG): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'image/jpeg', 'content-length': String(body.byteLength), ...headers },
  body,
});

const signIn = (headers: Record<string, string> = {}) =>
  post({ code: 'one-time-code', code_verifier: VERIFIER, redirect_uri: `${SITE}/` }, headers);

/** Stand in for the Portal, and count the calls it gets. */
function portal() {
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ access_token: 'token' }));
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

describe('every setting reaches the code that reads it', () => {
  it('ATLAS_VIEWER_BASE_URL and COMPANION_OIDC_ISSUER: the deployed site can sign somebody in', async () => {
    const asked = portal();
    const res = await call(workerEnv(), '/api/oidc/token', signIn());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ access_token: 'token' });
    expect(asked).toHaveBeenCalledOnce();
    expect(asked.mock.calls[0][0]).toBe(`${DEPLOYED_VARS.COMPANION_OIDC_ISSUER}/oauth2/token`);
  });

  it('COMPANION_OIDC_JWKS_URI and COMPANION_OIDC_AUDIENCE: they decide whose tokens count', async () => {
    const env = workerEnv({
      COMPANION_OIDC_ISSUER: 'https://issuer.example.test',
      COMPANION_OIDC_JWKS_URI: issuer.jwksUri,
      COMPANION_OIDC_AUDIENCE: 'another-atlas',
    });
    const token = (aud: string) => issuer.bearer({ iss: 'https://issuer.example.test', aud });
    const status = async (aud: string) =>
      (await call(env, '/api/media/config', { headers: { authorization: await token(aud) } })).status;

    expect(await status('another-atlas')).toBe(200);
    expect(await status('companion-atlas')).toBe(401);
  });

  it.each([{ ATLAS_ALLOW_DEV_AUTH: '1' }, { NODE_ENV: 'development' }])(
    'ATLAS_DEV_SUBJECT with %o: a deployment without sign-in runs as that person',
    async (allowed) => {
      const env = workerEnv({ COMPANION_OIDC_ISSUER: undefined, ATLAS_DEV_SUBJECT: 'somebody', ...allowed } as Partial<Env>);
      const res = await call(env, '/api/stories', post({ title: 'Trip' }));
      expect(await res.json()).toMatchObject({ access: { oidcSubject: 'somebody' } });
    },
  );

  it('without any of them the API answers nothing at all', async () => {
    const res = await call(workerEnv({ COMPANION_OIDC_ISSUER: undefined }), '/api/stories');
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ error: 'auth_not_configured' });
  });

  it('ATLAS_CORS_ORIGINS: only the named origins may read an answer', async () => {
    const env = workerEnv({ ATLAS_CORS_ORIGINS: 'capacitor://localhost' });
    const allowed = async (origin: string) =>
      (await call(env, '/api/stories', { headers: { origin } })).headers.get('access-control-allow-origin');

    expect(await allowed('capacitor://localhost')).toBe('capacitor://localhost');
    expect(await allowed(SITE)).toBeNull();
  });

  it('ATLAS_MAX_UPLOAD_BYTES and ATLAS_UPLOAD_CONTENT_TYPES: the limits it tells and keeps', async () => {
    const env = deployment({ ATLAS_MAX_UPLOAD_BYTES: '4', ATLAS_UPLOAD_CONTENT_TYPES: 'image/jpeg' });
    const config = await call(env, '/api/media/config', { headers: alice });
    expect(await config.json()).toMatchObject({ maxBytes: 4, contentTypes: ['image/jpeg'] });
    expect((await call(env, '/api/media', upload(alice))).status).toBe(413);
    expect((await call(env, '/api/media', upload({ ...alice, 'content-type': 'image/png' }))).status).toBe(415);
  });
});

describe('uploads', () => {
  it('are refused by their declared size, before any of the file is read', async () => {
    const env = deployment({ ATLAS_MAX_UPLOAD_BYTES: '4' });
    const tooBig = new Request(`${SITE}/api/media`, upload(alice));
    expect((await app.fetch(tooBig, env)).status).toBe(413);
    expect(tooBig.bodyUsed).toBe(false);

    const unknownSize = new Request(`${SITE}/api/media`, { ...upload(alice), headers: { ...alice, 'content-type': 'image/jpeg' } });
    expect((await app.fetch(unknownSize, env)).status).toBe(411);
    expect(unknownSize.bodyUsed).toBe(false);
  });

  it('stop at the total one account may store, and deleting one makes room again', async () => {
    const env = deployment();
    const first = await (await call(env, '/api/media', upload(alice))).json() as { key: string };
    const store = new D1Store(env.DB);
    expect(await store.reserveUpload('the-rest', 'user_alice', 1024 ** 3 - 2 * JPEG.byteLength, Infinity)).toBe(true);

    expect((await call(env, '/api/media', upload(alice))).status).toBe(201);
    const full = await call(env, '/api/media', upload(alice));
    expect(full.status).toBe(413);
    expect(await full.json()).toMatchObject({ error: 'storage_full' });
    expect((await call(env, '/api/media', upload(mallory))).status).toBe(201);

    expect((await call(env, `/api/media/o/${first.key}`, { method: 'DELETE', headers: alice })).status).toBe(204);
    expect((await call(env, '/api/media', upload(alice))).status).toBe(201);
  });

  it('that R2 refuses do not count towards that total', async () => {
    const media = fakeR2();
    const env = deployment({ MEDIA: media.bucket });
    media.fail();
    expect((await call(env, '/api/media', upload(alice))).status).toBe(502);

    const store = new D1Store(env.DB);
    expect(await store.reserveUpload('all-of-it', 'user_alice', 1024 ** 3, 1024 ** 3)).toBe(true);
  });

  it('can be read in parts, the only way Apple plays a video', async () => {
    const env = deployment();
    const { key } = (await (await call(env, '/api/media', upload(alice))).json()) as { key: string };
    const read = (range?: string) => call(env, `/api/media/o/${key}`, { headers: range ? { range } : {} });

    const part = await read('bytes=0-1');
    expect(part.status).toBe(206);
    expect(part.headers.get('content-range')).toBe(`bytes 0-1/${JPEG.length}`);
    expect(part.headers.get('content-length')).toBe('2');
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(JPEG.slice(0, 2));
    expect((await read(`bytes=${JPEG.length}-`)).status).toBe(416);

    for (const range of [undefined, 'bytes=-2', 'bytes=0-1,4-5', 'bytes=3-1']) {
      const whole = await read(range);
      expect([whole.status, whole.headers.get('accept-ranges')], range).toEqual([200, 'bytes']);
      expect((await whole.arrayBuffer()).byteLength, range).toBe(JPEG.length);
    }
  });

  it('can be deleted by the person who made them, and by nobody else', async () => {
    const media = fakeR2();
    const env = deployment({ MEDIA: media.bucket });
    const { key } = (await (await call(env, '/api/media', upload(alice))).json()) as { key: string };
    const path = `/api/media/o/${key}`;

    expect((await call(env, path, { method: 'DELETE' })).status).toBe(401);
    expect((await call(env, path, { method: 'DELETE', headers: mallory })).status).toBe(403);
    expect((await call(env, path)).status).toBe(200);

    expect((await call(env, path, { method: 'DELETE', headers: alice })).status).toBe(204);
    expect((await call(env, path)).status).toBe(404);
    expect(media.keys()).toEqual([]);
  });
});

describe('deleting', () => {
  async function story(env: Env, headers: Record<string, string>, sources: string[]) {
    const { id } = (await (await call(env, '/api/stories', post({ title: 'Trip' }, headers))).json()) as { id: string };
    expect((await call(env, `/api/stories/${id}/media`, post({ sources, reconstruct: 'auto' }, headers))).status).toBe(201);
    return id;
  }
  const uploaded = async (env: Env, headers: Record<string, string>) =>
    (await (await call(env, '/api/media', upload(headers))).json()) as { key: string; url: string };

  it('a story takes along the uploads that only it used', async () => {
    const media = fakeR2();
    const env = deployment({ MEDIA: media.bucket });
    const [only, shared, hers] = [await uploaded(env, alice), await uploaded(env, alice), await uploaded(env, mallory)];
    const id = await story(env, alice, [only.url, shared.url, hers.url]);
    await story(env, alice, [shared.url]);

    expect((await call(env, `/api/stories/${id}`, { method: 'DELETE', headers: alice })).status).toBe(204);
    expect(media.keys().sort()).toEqual([shared.key, hers.key].sort());
  });

  it('a story is kept when its uploads could not be deleted, so it can be tried again', async () => {
    const media = fakeR2();
    const env = deployment({ MEDIA: media.bucket });
    const id = await story(env, alice, [(await uploaded(env, alice)).url]);
    media.fail();

    vi.spyOn(console, 'error').mockImplementationOnce(() => {});
    const res = await call(env, `/api/stories/${id}`, { method: 'DELETE', headers: alice });
    expect(res.status).toBe(502);
    expect(await res.json()).toMatchObject({ error: 'storage_unavailable' });
    expect((await call(env, `/api/stories/${id}`, { headers: alice })).status).toBe(200);
  });

  it('an account takes everything of theirs, old uploads too, and nothing of anybody else', async () => {
    const media = fakeR2();
    const env = deployment({ MEDIA: media.bucket });
    const old = `u/user_alice-${subjectPrefix('user_alice')}/${'0'.repeat(32)}.jpg`;
    await media.bucket.put(old, JPEG.buffer, { httpMetadata: { contentType: 'image/jpeg' } });
    for (let i = 0; i < 3; i++) await uploaded(env, alice);
    const hers = await uploaded(env, mallory);
    const [mine, theirs] = [await story(env, alice, [old]), await story(env, mallory, [hers.url])];

    expect((await call(env, '/api/account', { method: 'DELETE' })).status).toBe(401);
    expect((await call(env, '/api/account', { method: 'DELETE', headers: alice })).status).toBe(204);

    expect(media.keys()).toEqual([hers.key]);
    expect((await call(env, `/api/stories/${mine}`, { headers: alice })).status).toBe(404);
    expect((await call(env, `/api/stories/${theirs}`, { headers: mallory })).status).toBe(200);
    const left = await env.DB.prepare('SELECT story_id FROM jobs').bind().all<{ story_id: string }>();
    expect(left.results.map((job) => job.story_id)).toEqual([theirs]);
  });
});

describe('a story read by somebody else', () => {
  it('leaves out what is near the home of its owner, who still gets all of it', async () => {
    const env = deployment({ DB: fakeD1() });
    const store = new D1Store(env.DB);
    const { id } = await store.createStory({
      title: 'Lisbon weekend',
      media: [
        { id: 'm-home', kind: 'image', uri: 'https://example.test/sofa.jpg', location: { lat: 38.7213, lon: -9.1453 } },
        { id: 'm-cafe', kind: 'image', uri: 'https://example.test/cafe.jpg', location: { lat: 38.7139, lon: -9.1334 } },
      ],
      scenes: [
        { id: 's-home', title: 'Leaving home', camera: { location: { lat: 38.7211, lon: -9.1456 } }, mediaIds: ['m-home'] },
        { id: 's-cafe', title: 'Coffee', camera: { location: { lat: 38.7139, lon: -9.1334 } }, mediaIds: ['m-cafe'] },
      ],
      access: { visibility: 'unlisted', oidcSubject: 'user_alice' },
    } as Partial<Story> & { title: string });
    // What publishing keeps with it.
    await store.updateStory(id, { sharing: { places: [{ kind: 'home', lat: 38.7211, lon: -9.1456 }], putBack: [] } });

    for (const [path, headers] of [[`/api/public/stories/${id}`, {}], [`/api/stories/${id}`, mallory]] as const) {
      const text = await (await call(env, path, { headers })).text();
      expect(JSON.parse(text)).toMatchObject({ media: [{ id: 'm-cafe' }], scenes: [{ id: 's-cafe' }] });
      expect(text).not.toMatch(/sofa|Leaving home|"sharing"|38\.721/);
    }
    const whole = JSON.parse(await (await call(env, `/api/stories/${id}`, { headers: alice })).text());
    expect(whole).toMatchObject({ media: [{ id: 'm-home' }, { id: 'm-cafe' }], scenes: [{ id: 's-home' }, { id: 's-cafe' }], sharing: {} });
  });

  it('does not say whose account it is, or what came with a photo', async () => {
    const env = deployment({ DB: fakeD1() });
    const { id } = await new D1Store(env.DB).createStory({
      title: 'Trip',
      author: 'user_alice',
      media: [{ id: 'm1', kind: 'image', uri: 'https://example.test/a.jpg', exif: { SerialNumber: '12345' } }],
      access: { visibility: 'unlisted', oidcSubject: 'user_alice' },
    });

    for (const path of [`/api/public/stories/${id}`, `/api/stories/${id}`]) {
      const text = await (await call(env, path, { headers: mallory })).text();
      expect(JSON.parse(text)).toMatchObject({ id, media: [{ id: 'm1' }], access: { visibility: 'unlisted' } });
      expect(text).not.toMatch(/user_alice|SerialNumber/);
    }
    const whole = await (await call(env, `/api/stories/${id}`, { headers: alice })).text();
    expect(whole).toMatch(/user_alice.*SerialNumber|SerialNumber.*user_alice/s);
  });

  it('is in the list only when it is public', async () => {
    const env = deployment();
    const store = new D1Store(env.DB);
    const seed = (visibility: 'private' | 'unlisted' | 'public') =>
      store.createStory({ title: visibility, access: { visibility, oidcSubject: 'user_alice' } });
    await seed('private');
    await seed('unlisted');
    await seed('public');
    const titles = async (headers: Record<string, string> = {}) =>
      ((await (await call(env, '/api/stories', { headers })).json()) as Array<{ title: string }>).map((s) => s.title).sort();

    expect(await titles()).toEqual(['public']);
    expect(await titles(mallory)).toEqual(['public']);
    expect(await titles(alice)).toEqual(['private', 'public', 'unlisted']);
  });
});

describe('a body that is not what the route takes is a 400', () => {
  it.each([
    ['media', 'not json'],
    ['media', 'null'],
    ['media', {}],
    ['media', { sources: 'https://example.test/a.jpg' }],
    ['media', { sources: [1] }],
    ...UNREADABLE_BODIES,
    ['scenes', 'not json'],
    ['scenes', 'null'],
    ['scenes', { title: ' ' }],
    ['scenes', { title: 1 }],
    ['publish', 'not json'],
  ])('POST /api/stories/:id/%s with %j', async (route, body) => {
    const env = deployment();
    const store = new D1Store(env.DB);
    const story = await store.createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
    const res = await call(env, `/api/stories/${story.id}/${route}`, post(body, alice));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_body' });
    expect(await store.getStory(story.id)).toEqual(story);
  });
});

it.each(BODIES_WITH_MORE)('POST /api/stories/%s with %j ignores %j, and says so', async (route, body, ignored) => {
  const env = deployment();
  const { id } = await new D1Store(env.DB).createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
  const res = await call(env, route ? `/api/stories/${id}/${route}` : '/api/stories', post(body, alice));
  expect([res.status, (await res.json()).ignored]).toEqual([201, ignored]);
});

it('what the routes take opens in the viewer', async () => {
  const env = deployment();
  const { id } = await new D1Store(env.DB).createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
  for (const [route, body] of READABLE_BODIES) {
    expect((await call(env, `/api/stories/${id}/${route}`, post(body, alice))).status, route).toBeLessThan(300);
  }
  const shared = loadStory(await (await call(env, `/api/public/stories/${id}`)).json());
  expect(shared.media).toMatchObject([
    { location: { lat: 64, lon: -21 } },
    { location: { lat: 65, lon: -18 }, capturedAt: '2026-03-11T09:00:00Z', caption: 'Geyser' },
    {},
  ]);
  expect(shared.scenes).toHaveLength(5);
});

it.each(PUBLISH_TEXTS)('publishing with the text %j answers %i', async (body, status, answer) => {
  const env = deployment();
  const { id } = await new D1Store(env.DB).createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
  const res = await call(env, `/api/stories/${id}/publish`, { method: 'POST', headers: alice, body });
  expect(res.status).toBe(status);
  expect(await res.json()).toMatchObject(answer);
  expect((await call(env, `/api/public/stories/${id}`)).status).toBe(status === 200 ? 200 : 403);
});

it('composing keeps the scenes that somebody wrote when no photo has a place', async () => {
  const env = deployment();
  const { id } = await new D1Store(env.DB).createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
  await call(env, `/api/stories/${id}/scenes`, post({ title: 'Arrival' }, alice));
  const res = await call(env, `/api/stories/${id}/compose`, post({}, alice));
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ scenes: [{ title: 'Arrival' }] });
});

it('a scene that names a photo but no camera looks at the place of the photo', async () => {
  const env = deployment();
  const store = new D1Store(env.DB);
  const { id } = await store.createStory({ title: 'Trip', access: { visibility: 'private', oidcSubject: 'user_alice' } });
  await store.addMedia(id, [{ id: 'p1', kind: 'image', uri: 'https://example.test/a.jpg', location: { lat: 64, lon: -21 } }]);
  const res = await call(env, `/api/stories/${id}/scenes`, post({ title: 'Geyser', mediaIds: ['p1'] }, alice));
  expect(await res.json()).toMatchObject({ camera: { location: { lat: 64, lon: -21 } } });
});

describe('a new story', () => {
  it.each([
    [201, { title: 'Trip', description: 'Two weeks' }],
    [400, { title: ' ' }],
    [400, { title: 'x'.repeat(301) }],
    [400, { title: 'Trip', description: 1 }],
    [413, { title: 'Trip', description: 'x'.repeat(1024 * 1024) }],
  ])('is a %i for %.60j', async (status, body) => {
    expect((await call(deployment(), '/api/stories', post(body, alice))).status).toBe(status);
  });
});

describe('limits', () => {
  it('sign-ins, by address', async () => {
    portal();
    const env = workerEnv();
    const from = async (address: string) => call(env, '/api/oidc/token', signIn({ 'cf-connecting-ip': address }));
    for (let i = 0; i < RATE_LIMITS.SIGNIN_LIMIT; i++) expect((await from('192.0.2.1')).status).toBe(200);

    const refused = await from('192.0.2.1');
    expect(refused.status).toBe(429);
    expect(refused.headers.get('retry-after')).toBe('60');
    expect((await from('192.0.2.2')).status).toBe(200);
  });

  it('changes, by account, while reading goes on', async () => {
    const env = deployment();
    const create = async (headers: Record<string, string>) => (await call(env, '/api/stories', post({ title: 'Trip' }, headers))).status;
    for (let i = 0; i < RATE_LIMITS.WRITE_LIMIT; i++) expect(await create(alice)).toBe(201);

    expect(await create(alice)).toBe(429);
    expect(await create(mallory)).toBe(201);
    expect((await call(env, '/api/media/config', { headers: alice })).status).toBe(200);
  });
});

describe('an address that is neither a file nor a route', () => {
  it('answers 404 with a page that leads home', async () => {
    expect(NOT_FOUND_HANDLING).toBe('none');
    const res = await call(workerEnv({ COMPANION_OIDC_ISSUER: undefined }), '/privacy');
    const page = await res.text();
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(page).toContain('href="/"');
    expect(page).toContain('content="noindex"');
  });

  it('answers 404 as data under /api/', async () => {
    const res = await call(workerEnv(), '/api/nothing');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'not_found' });
  });
});

describe('security headers', () => {
  it('are on every answer, and an uploaded file keeps its own stricter policy', async () => {
    const env = deployment();
    const { key } = (await (await call(env, '/api/media', upload(alice))).json()) as { key: string };
    const policy = async (path: string) => {
      const { headers } = await call(env, path);
      expect(headers.get('x-content-type-options'), path).toBe('nosniff');
      expect(headers.get('strict-transport-security'), path).toBe('max-age=31536000');
      return headers.get('content-security-policy');
    };

    expect(await policy('/healthz')).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(await policy('/api/stories/none')).toBe("default-src 'none'; frame-ancestors 'none'");
    expect(await policy(`/api/media/o/${key}`)).toBe("default-src 'none'; sandbox");
    // The page has a stylesheet, which that first policy would block.
    expect(await policy('/privacy')).toBeNull();
  });
});
