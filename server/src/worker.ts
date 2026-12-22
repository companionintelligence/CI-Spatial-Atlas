/**
 * Companion Atlas — Cloudflare Worker entry point.
 *
 * A parallel deployment target to index.ts (Fastify), not a replacement:
 * this is the "prod env" for the standalone Cloudflare-hosted viewer at
 * atlas.ci.computer, serving the REST surface the viewer actually calls
 * (story CRUD, publish, media upload/download) against D1 + R2 instead of
 * Postgres/Redis/S3. Out of scope here, on purpose:
 *
 *   - The MCP tool surface (mcp.ts) — OpenClaw/Hermes/agent clients keep
 *     using the containerized Fastify deployment's /mcp endpoint.
 *   - Real reconstruction (pipeline.ts's `reconstruct()`) — COLMAP,
 *     OpenDroneMap, and Nerfstudio need a GPU worker container that
 *     Cloudflare Workers cannot run. `POST /api/stories/:id/media` still
 *     enqueues a job here (so the API shape matches the Fastify server),
 *     but nothing ever drains it in this deployment; it stays `queued`.
 *     Point reconstruction requests at the containerized stack until a
 *     Workers-reachable queue + GPU worker exists.
 *
 * Static assets (the viewer-react build) are served directly by Cloudflare's
 * assets layer, never through this file — wrangler.toml's `run_worker_first`
 * names only `/api/*` and `/healthz`, so every other address that is a file
 * (the page, JS/CSS, Cesium's static assets) is answered before this fetch
 * handler runs at all. An address that is neither a file nor a route ends up in
 * `app.notFound` below.
 *
 * Route-for-route, this mirrors api.ts + media.ts; see those files for why
 * each authorization check exists. What differs is only the runtime seam:
 * Hono's Context instead of Fastify's req/reply, D1/R2 bindings instead of
 * SQLite and an S3 client, and `env` passed explicitly instead of read from
 * `process.env` (Workers never populates the latter for these variables).
 * The Worker also counts: requests per caller, and stored bytes per account.
 */

import { Hono, type Context, type Next } from 'hono';
import { bodyLimit } from 'hono/body-limit';

import {
  canRead,
  canWrite,
  devAuthBypassAllowed,
  isAuthenticated,
  oidcConfigFromEnv,
  verifyBearer,
  type AuthContext,
} from './auth.js';
import { sceneInstantFromTime } from './compose.js';
import { CiMemoryConnector, HermesConnector, OpenClawConnector } from './connectors.js';
import {
  corsOriginCheck,
  corsPolicyFromEnv,
  CORS_ALLOWED_HEADERS,
  CORS_EXPOSED_HEADERS,
  CORS_METHODS,
} from './cors.js';
import { eraseAccount, eraseStory, type UploadFiles } from './erase.js';
import {
  isUploadKey,
  keyBelongsTo,
  mediaKindFor,
  newObjectKey,
  NO_SUCH_RANGE,
  normaliseContentType,
  oneRange,
  uploadLimitsFromEnv,
} from './object-store.js';
import { r2Delete, r2Get, r2List, r2Put } from './object-store-r2.js';
import { exchangeAuthorizationCode } from './oidc-exchange.js';
import { ingest, reconstruct, type ReconstructBackend } from './pipeline.js';
import { isAddMediaBody, isAddSceneBody, isCreateStoryBody, MAX_JSON_BYTES } from './request-bodies.js';
import type { MediaItem, Scene, Story } from './schema.js';
import { D1Store } from './store-d1.js';
import { listStoriesFor, storyFor } from './story-view.js';
import { VERSION } from './version.js';

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS: Fetcher;
  /** Sign-ins and changes per minute (wrangler.toml). A deployment without them has no limit. */
  SIGNIN_LIMIT?: RateLimit;
  WRITE_LIMIT?: RateLimit;

  ATLAS_VIEWER_BASE_URL?: string;
  ATLAS_API_BASE_URL?: string;
  ATLAS_CORS_ORIGINS?: string;
  ATLAS_MAX_UPLOAD_BYTES?: string;
  ATLAS_UPLOAD_CONTENT_TYPES?: string;

  COMPANION_OIDC_ISSUER?: string;
  COMPANION_OIDC_JWKS_URI?: string;
  COMPANION_OIDC_AUDIENCE?: string;
  ATLAS_DEV_SUBJECT?: string;
  ATLAS_ALLOW_DEV_AUTH?: string;

  CI_MEMORY_URL?: string;
  CI_MEMORY_TOKEN?: string;
  CI_MEMORY_API_KEY?: string;
  OPENCLAW_URL?: string;
  HERMES_URL?: string;
}

type Vars = { auth: AuthContext };
type AppContext = Context<{ Bindings: Env; Variables: Vars }>;

/** What one account may store here, over all its uploads. */
const ACCOUNT_UPLOAD_BYTES = 1024 ** 3;

/** The settings in `env`, for the shared auth/cors/object-store/sign-in
 *  helpers: they are typed against `NodeJS.ProcessEnv` (and default to
 *  `process.env` for index.ts, the Fastify entry point), which Workers never
 *  populates. Everything but the bindings goes along, because a list of names
 *  here goes stale the day a helper starts to read one more. */
function toProcessEnv(env: Env): NodeJS.ProcessEnv {
  const {
    DB: _db, MEDIA: _media, ASSETS: _assets, SIGNIN_LIMIT: _signIn, WRITE_LIMIT: _write,
    ...settings
  } = env;
  return settings;
}

function connectorsFromEnv(env: Env) {
  return {
    memory: new CiMemoryConnector(env.CI_MEMORY_URL ?? '', env.CI_MEMORY_TOKEN ?? '', env.CI_MEMORY_API_KEY ?? ''),
    openclaw: new OpenClawConnector(env.OPENCLAW_URL ?? ''),
    hermes: new HermesConnector(env.HERMES_URL ?? ''),
  };
}

/** Load the story at `id` for a caller who intends to mutate it, or the
 *  right refusal Response to return as-is. Mirrors `writableStory` in
 *  api.ts — see there for why an ownerless story fails closed. */
async function writableStory(
  c: AppContext,
  store: D1Store,
  id: string,
): Promise<{ story: null; refusal: Response } | { story: Story; refusal: null }> {
  const story = await store.getStory(id);
  if (!story) return { story: null, refusal: c.json({ error: 'not_found' }, 404) };
  if (!canWrite(story.access?.oidcSubject, c.get('auth'))) {
    return { story: null, refusal: c.json({ error: 'forbidden' }, 403) };
  }
  return { story, refusal: null };
}

/** The uploads in R2, and with them the rows that count towards an account's total. */
function uploadFiles(env: Env): NonNullable<UploadFiles> {
  return {
    list: (prefix) => r2List(env.MEDIA, prefix),
    delete: async (keys) => {
      await r2Delete(env.MEDIA, keys);
      await new D1Store(env.DB).forgetUploads(keys);
    },
  };
}

/** Run a deletion and answer 204, or 502 when it stopped half way. Mirrors
 *  `erased` in api.ts: files go first, so the same call finishes it later. */
async function erased(c: AppContext, erase: () => Promise<void>): Promise<Response> {
  try {
    await erase();
  } catch (err) {
    console.error(err);
    return c.json(
      {
        error: 'storage_unavailable',
        message: 'Not everything could be deleted just now. Please try again in a moment.',
      },
      502,
    );
  }
  return c.body(null, 204);
}

/** Cloudflare counts in each of its locations apart, so this slows abuse down
 *  and is no exact quota. */
async function overLimit(limiter: RateLimit | undefined, key: string): Promise<boolean> {
  return limiter !== undefined && !(await limiter.limit({ key })).success;
}

/** The upload panel shows `message`, and the sign-in shows `error_description`. */
function slowDown(c: AppContext): Response {
  const message = 'Too many requests in a short time. Please wait a minute, then try again.';
  return c.json({ error: 'too_many_requests', message, error_description: message }, 429, { 'retry-after': '60' });
}

function tooLarge(maxBytes: number) {
  return {
    error: 'file_too_large',
    maxBytes,
    message: `This file is larger than the ${formatBytes(maxBytes)} this server accepts. Nothing was stored.`,
  };
}

/**
 * Duplicated from media.ts (`mediaUrl`/`formatBytes`) rather than imported:
 * media.ts pulls in `fastify` (its `registerMediaRoutes` builds routes
 * against `FastifyInstance`) and relies on the `req.auth` module
 * augmentation api.ts declares — neither belongs in a Workers bundle, and
 * importing just these two pure one-liners would drag the whole file's
 * Fastify types into this program regardless. Two small formatting
 * functions duplicated is a better trade than a Fastify dependency in a
 * Worker that never runs Fastify.
 */
function mediaUrl(apiBaseUrl: string, key: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}/media/o/${key}`;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${round(bytes / 1024 ** 3)} GB`;
  if (bytes >= 1024 * 1024) return `${round(bytes / 1024 ** 2)} MB`;
  if (bytes >= 1024) return `${round(bytes / 1024)} kB`;
  return `${bytes} bytes`;
}

const round = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

const app = new Hono<{ Bindings: Env; Variables: Vars }>();

// ── Security headers ─────────────────────────────────────────────────────
// For the answers made here. Files get theirs from viewer-react/public/_headers.
app.use('*', async (c, next) => {
  await next();

  const { headers } = c.res;
  headers.set('x-content-type-options', 'nosniff');
  headers.set('referrer-policy', 'strict-origin-when-cross-origin');
  headers.set('strict-transport-security', 'max-age=31536000');
  // Data may load nothing. The not-found page is styled, so it keeps the policy it came with.
  const isPage = headers.get('content-type')?.startsWith('text/html');
  if (!isPage && !headers.has('content-security-policy')) {
    headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
  }
});

// ── CORS ─────────────────────────────────────────────────────────────────
// Same policy and exact-origin matching as cors.ts; see there for why
// reflection and credentials are both deliberately absent.
app.use('*', async (c, next) => {
  const policy = corsPolicyFromEnv(toProcessEnv(c.env));
  const check = corsOriginCheck(policy);
  const origin = c.req.header('origin');
  let allowed = false;
  check(origin, (_err, ok) => {
    allowed = ok;
  });

  if (c.req.method === 'OPTIONS') {
    const headers = new Headers({
      'access-control-allow-methods': CORS_METHODS.join(', '),
      'access-control-allow-headers': CORS_ALLOWED_HEADERS.join(', '),
      'access-control-max-age': '600',
    });
    if (origin && allowed) {
      headers.set('access-control-allow-origin', origin);
      headers.set('vary', 'origin');
    }
    return new Response(null, { status: 204, headers });
  }

  await next();

  if (origin && allowed && c.res) {
    c.res.headers.set('access-control-allow-origin', origin);
    c.res.headers.set('vary', 'origin');
    c.res.headers.set('access-control-expose-headers', CORS_EXPOSED_HEADERS.join(', '));
  }
});

// ── Refuse to serve the dev-auth bypass in a deployed environment ─────────
// The Fastify entry point (index.ts) enforces this once at process boot via
// `assertAuthSafeToBoot()`; a Worker has no boot phase; a request does, so
// the same rule runs here, per request, for every path under /api.
// Reuses `oidcConfigFromEnv`/`devAuthBypassAllowed` directly rather than
// `assertAuthSafeToBoot` itself, since that throws-to-crash-the-process by
// design (see auth.ts) and a Worker should answer 500, not attempt to exit.
app.use('/api/*', async (c, next) => {
  const env = toProcessEnv(c.env);
  if (!oidcConfigFromEnv(env) && !devAuthBypassAllowed(env)) {
    return c.json(
      {
        error: 'auth_not_configured',
        message:
          'COMPANION_OIDC_ISSUER is not set on this deployment, which would otherwise run every ' +
          'request as the fully-scoped dev subject. Set COMPANION_OIDC_ISSUER (+ COMPANION_OIDC_AUDIENCE) ' +
          'in wrangler.toml, or ATLAS_ALLOW_DEV_AUTH=1 to accept the bypass deliberately.',
      },
      500,
    );
  }
  await next();
});

// ── Auth: attach the verified (or anonymous/dev) context to every request ──
app.use('/api/*', async (c, next) => {
  const auth = await verifyBearer(c.req.header('authorization'), toProcessEnv(c.env));
  c.set('auth', auth);
  await next();
});

const jsonLimit = bodyLimit({ maxSize: MAX_JSON_BYTES, onError: (c) => c.json({ error: 'body_too_large' }, 413) });
app.use('/api/stories/*', jsonLimit);
app.use('/api/oidc/*', jsonLimit);

async function requireAuth(c: AppContext, next: Next) {
  const auth = c.get('auth');
  if (!isAuthenticated(auth)) return c.json({ error: 'unauthenticated' }, 401);
  if (c.req.method !== 'GET' && (await overLimit(c.env.WRITE_LIMIT, auth.subject))) return slowDown(c);
  await next();
}

app.get('/healthz', (c) => c.json({ ok: true, service: 'companion-atlas', version: VERSION }));

// ── Browser sign-in: the Portal's code is redeemed here, not in the page ──
// The viewer posts the code it was given with its PKCE verifier. The Portal is called
// from this Worker, so the page needs no CORS grant on the Portal. See oidc-exchange.ts.
app.post('/api/oidc/token', async (c) => {
  // Nobody is signed in yet, so the address is all there is to count by.
  if (await overLimit(c.env.SIGNIN_LIMIT, c.req.header('cf-connecting-ip') ?? 'unknown')) return slowDown(c);

  const input: unknown = await c.req.json().catch(() => null);
  const result = await exchangeAuthorizationCode(input, toProcessEnv(c.env));

  return new Response(JSON.stringify(result.body), {
    status: result.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
});

// ── Media upload ────────────────────────────────────────────────────────
app.get('/api/media/config', requireAuth, (c) => {
  const limits = uploadLimitsFromEnv(toProcessEnv(c.env));
  return c.json({ configured: true, maxBytes: limits.maxBytes, contentTypes: limits.contentTypes });
});

app.post('/api/media', requireAuth, async (c) => {
  const limits = uploadLimitsFromEnv(toProcessEnv(c.env));
  const contentType = normaliseContentType(c.req.header('content-type'));
  if (!contentType || !limits.contentTypes.includes(contentType)) {
    return c.json(
      {
        error: 'unsupported_media_type',
        message: `${contentType ?? 'A missing content type'} cannot be uploaded. Accepted types: ${limits.contentTypes.join(', ')}.`,
        contentTypes: limits.contentTypes,
      },
      415,
    );
  }

  // Refused by its declared length, before any of it is held in memory.
  const declared = c.req.header('content-length');
  if (!declared) {
    return c.json(
      { error: 'length_required', message: 'The upload did not say how large it is. Nothing was stored.' },
      411,
    );
  }
  if (Number(declared) > limits.maxBytes) return c.json(tooLarge(limits.maxBytes), 413);

  const body = await c.req.arrayBuffer();
  if (body.byteLength === 0) {
    return c.json({ error: 'empty_upload', message: 'The request carried no bytes. Nothing was stored.' }, 400);
  }
  if (body.byteLength > limits.maxBytes) {
    return c.json(tooLarge(limits.maxBytes), 413);
  }

  const { subject } = c.get('auth');
  const key = newObjectKey(subject, contentType);
  const store = new D1Store(c.env.DB);
  if (!(await store.reserveUpload(key, subject, body.byteLength, ACCOUNT_UPLOAD_BYTES))) {
    return c.json(
      {
        error: 'storage_full',
        message:
          `This would take your uploads over the ${formatBytes(ACCOUNT_UPLOAD_BYTES)} each account has here. ` +
          'Nothing was stored. Delete uploads or stories you no longer need, then try again.',
      },
      413,
    );
  }
  try {
    await r2Put(c.env.MEDIA, key, body, contentType);
  } catch {
    await store.forgetUploads([key]);
    return c.json(
      { error: 'storage_unavailable', message: 'The object store rejected the upload. Nothing was stored.' },
      502,
    );
  }

  const apiBaseUrl = c.env.ATLAS_API_BASE_URL ?? new URL('/api', c.req.url).toString();
  return c.json(
    { key, url: mediaUrl(apiBaseUrl, key), contentType, kind: mediaKindFor(contentType), bytes: body.byteLength },
    201,
  );
});

const requestedKey = (c: AppContext) => c.req.path.replace(/^\/api\/media\/o\//, '');

app.get('/api/media/o/*', async (c) => {
  const key = requestedKey(c);
  if (!isUploadKey(key)) return c.json({ error: 'not_found' }, 404);

  const range = oneRange(c.req.header('range'));
  const object = await r2Get(c.env.MEDIA, key, range);
  if (!object) return c.json({ error: 'not_found' }, 404);
  if (object === NO_SUCH_RANGE) return c.json({ error: 'no_such_range' }, 416, { 'accept-ranges': 'bytes' });

  const part = range && object.range && 'offset' in object.range ? object.range : undefined;
  const { offset = 0, length = object.size - offset } = part ?? {};
  return new Response(object.body, {
    status: part ? 206 : 200,
    headers: {
      ...(part && { 'content-range': `bytes ${offset}-${offset + length - 1}/${object.size}` }),
      'accept-ranges': 'bytes',
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'content-length': String(length),
      // Two independent guards against an uploaded file being interpreted
      // as a document on this origin — see media.ts for the full reasoning.
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-disposition': 'inline',
      'cache-control': 'private, max-age=3600',
    },
  });
});

app.delete('/api/media/o/*', requireAuth, async (c) => {
  const key = requestedKey(c);
  if (!isUploadKey(key)) return c.json({ error: 'not_found' }, 404);
  const auth = c.get('auth');
  if (!keyBelongsTo(key, auth.subject) && !auth.scopes.includes('*')) return c.json({ error: 'forbidden' }, 403);

  return erased(c, () => uploadFiles(c.env).delete([key]));
});

// ── Public, shareable story document the viewer fetches ───────────────────
app.get('/api/public/stories/:id', async (c) => {
  const store = new D1Store(c.env.DB);
  const story = await store.getStory(c.req.param('id')!);
  if (!story) return c.json({ error: 'not_found' }, 404);
  if (!canRead(story.access?.visibility, story.access?.oidcSubject, c.get('auth'))) {
    return c.json({ error: 'forbidden' }, 403);
  }
  return c.json(storyFor(c.get('auth'), story));
});

// ── Authenticated story CRUD ───────────────────────────────────────────────
app.get('/api/stories', async (c) =>
  c.json(await listStoriesFor(c.get('auth'), new D1Store(c.env.DB), c.req.query('after'))),
);

app.post('/api/stories', requireAuth, async (c) => {
  const body: unknown = await c.req.json().catch(() => null);
  if (!isCreateStoryBody(body)) return c.json({ error: 'invalid_body' }, 400);
  const auth = c.get('auth');
  const store = new D1Store(c.env.DB);
  const story = await store.createStory({
    title: body.title,
    description: body.description,
    author: auth.subject,
    access: { visibility: 'private', oidcSubject: auth.subject },
  });
  return c.json(story, 201);
});

app.get('/api/stories/:id', async (c) => {
  const store = new D1Store(c.env.DB);
  const story = await store.getStory(c.req.param('id')!);
  if (!story) return c.json({ error: 'not_found' }, 404);
  if (!canRead(story.access?.visibility, story.access?.oidcSubject, c.get('auth'))) {
    return c.json({ error: 'forbidden' }, 403);
  }
  return c.json(storyFor(c.get('auth'), story));
});

app.delete('/api/stories/:id', requireAuth, async (c) => {
  const store = new D1Store(c.env.DB);
  const { story, refusal } = await writableStory(c, store, c.req.param('id')!);
  if (!story) return refusal;
  return erased(c, () => eraseStory(store, uploadFiles(c.env), story));
});

// Everything this server keeps for the caller: their stories, jobs and uploads.
app.delete('/api/account', requireAuth, async (c) =>
  erased(c, () => eraseAccount(new D1Store(c.env.DB), uploadFiles(c.env), c.get('auth').subject)),
);

app.post('/api/stories/:id/media', requireAuth, async (c) => {
  const store = new D1Store(c.env.DB);
  const { story, refusal } = await writableStory(c, store, c.req.param('id')!);
  if (!story) return refusal;

  const body: unknown = await c.req.json().catch(() => null);
  if (!isAddMediaBody(body)) return c.json({ error: 'invalid_body' }, 400);
  const { media } = await ingest({ sources: body.sources, hints: { defaultLocation: body.defaultLocation } });
  if (!(await store.addMedia(story.id, media))) return c.json({ error: 'not_found' }, 404);

  let job: string | undefined;
  if (body.reconstruct && body.reconstruct !== 'none') {
    const j = await reconstruct(
      { storyId: story.id, mediaIds: media.map((m) => m.id), backend: body.reconstruct as ReconstructBackend },
      store,
    );
    job = j.id;
  }
  return c.json({ mediaIds: media.map((m) => m.id), reconstructJob: job }, 201);
});

app.post('/api/stories/:id/scenes', requireAuth, async (c) => {
  const store = new D1Store(c.env.DB);
  const { story, refusal } = await writableStory(c, store, c.req.param('id')!);
  if (!story) return refusal;

  const body: unknown = await c.req.json().catch(() => null);
  if (!isAddSceneBody(body)) return c.json({ error: 'invalid_body' }, 400);
  const scene: Scene = {
    id: `scene_${crypto.randomUUID()}`,
    title: body.title,
    narrative: body.narrative,
    time: body.time,
    camera: body.camera,
    mediaIds: body.mediaIds,
    transition: body.transition ?? { kind: 'fly', durationMs: 1800 },
  };
  const added = await store.addScene(story.id, scene);
  return added ? c.json(added, 201) : c.json({ error: 'not_found' }, 404);
});

app.post('/api/stories/:id/compose', requireAuth, async (c) => {
  const store = new D1Store(c.env.DB);
  const { story, refusal } = await writableStory(c, store, c.req.param('id')!);
  if (!story) return refusal;

  const located = story.media.filter(
    (m): m is MediaItem & { location: NonNullable<MediaItem['location']> } => !!m.location,
  );
  const ordered = [...located].sort((a, b) => sceneInstantFromTime(a.capturedAt) - sceneInstantFromTime(b.capturedAt));
  const scenes: Scene[] = ordered.map((m, i) => ({
    id: `scene_auto_${i}`,
    title: m.caption ?? `Stop ${i + 1}`,
    time: m.capturedAt,
    camera: { location: { lat: m.location.lat, lon: m.location.lon }, pitch: -40, range: 2600 },
    mediaIds: [m.id],
    transition: { kind: 'fly', durationMs: 1800 },
  }));
  const updated = await store.updateStory(story.id, { scenes });
  return updated ? c.json(updated) : c.json({ error: 'not_found' }, 404);
});

app.post('/api/stories/:id/publish', requireAuth, async (c) => {
  const store = new D1Store(c.env.DB);
  const { story: existing, refusal } = await writableStory(c, store, c.req.param('id')!);
  if (!existing) return refusal;

  const body = await c
    .req.json<{ visibility?: 'private' | 'unlisted' | 'public'; notify?: string } | null>()
    .catch(() => null);
  const auth = c.get('auth');
  // Keep the original owner — see the matching route in api.ts for why a
  // `*`-scoped caller must not take ownership by publishing someone else's story.
  const story = await store.updateStory(existing.id, {
    access: {
      visibility: body?.visibility ?? 'unlisted',
      oidcSubject: existing.access?.oidcSubject ?? auth.subject,
    },
  });
  if (!story) return c.json({ error: 'not_found' }, 404);

  const apiBaseUrl = c.env.ATLAS_API_BASE_URL ?? new URL('/api', c.req.url).toString();
  const viewerBaseUrl = c.env.ATLAS_VIEWER_BASE_URL ?? new URL(c.req.url).origin;
  const storyJsonUrl = `${apiBaseUrl}/public/stories/${story.id}`;
  const viewerUrl = `${viewerBaseUrl}/?story=${encodeURIComponent(storyJsonUrl)}`;

  const connectors = connectorsFromEnv(c.env);
  // Matches api.ts exactly: `saveStory` (not `saveStoryMemory`) is what the
  // Fastify route calls too, and is a documented no-op there — see
  // connectors.ts. Not this port's place to change that behavior.
  await connectors.memory.saveStory(story.id, viewerUrl, auth.token);
  await connectors.openclaw.notifyStoryReady(story.id, viewerUrl);
  if (body?.notify) await connectors.hermes.deliver(viewerUrl, body.notify);

  return c.json({ viewerUrl, storyJsonUrl });
});

// Jobs carry a story's reconstruction state, so they are scoped to that
// story's readers rather than served to anyone holding the job id.
app.get('/api/jobs/:id', requireAuth, async (c) => {
  const store = new D1Store(c.env.DB);
  const job = await store.get(c.req.param('id')!);
  if (!job) return c.json({ error: 'not_found' }, 404);
  if (job.storyId) {
    const story = await store.getStory(job.storyId);
    if (story && !canRead(story.access?.visibility, story.access?.oidcSubject, c.get('auth'))) {
      return c.json({ error: 'forbidden' }, 403);
    }
  }
  return c.json(job);
});

// ── Neither a file nor a route ─────────────────────────────────────────────
// The page is a file as well, viewer-react/public/404.html, and wrangler.toml
// says why it is fetched here and not left to the assets layer.
app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/')) return c.json({ error: 'not_found' }, 404);
  const page = await c.env.ASSETS.fetch(new URL('/404', c.req.url));
  return new Response(page.body, { status: 404, headers: page.headers });
});

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: 'internal_error' }, 500);
});

export default app;
