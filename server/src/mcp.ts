/**
 * Companion Atlas MCP API.
 *
 * The tool surface that lets any MCP client — OpenClaw, Hermes, the CI agent,
 * or a human in an MCP-capable app — build and publish 4D scrapbook stories,
 * manually or automatically. Each story is a `companion.atlas/story@1` document
 * (see src/atlas/schema.ts) that the web viewer renders.
 *
 * Exposed over two transports (see index.ts / mcp-stdio.ts):
 *   - stdio              — for local agents and `claude mcp add`.
 *   - Streamable HTTP    — for suite services, authenticated with Companion OIDC.
 *
 * Authorisation: `AtlasDeps.auth` carries the caller's verified `AuthContext`,
 * and every tool below is scoped by it — the same ownership model the REST API
 * enforces (see auth.ts). Over HTTP, index.ts builds a fresh server per request
 * with that request's `req.auth`; over stdio the local process is the trust
 * boundary, so mcp-stdio.ts passes the fully-scoped dev subject. Tools that
 * write require a verified subject; reads honour `canRead`, which keeps
 * public/unlisted stories fetchable, and `story-view.ts`, which keeps unlisted
 * ones out of a stranger's list and the owner's account id out of the document.
 *
 * Tools:
 *   atlas_create_story      create an empty story
 *   atlas_query_memory      pull geotagged memories from CI-Server to seed one
 *   atlas_ingest_media      ingest image/image-set/video → MediaItems (+ optional 3D reconstruction)
 *   atlas_get_job           poll a reconstruction/ingest job
 *   atlas_add_scene         append a narrative scene (a scrapbook page / keyframe)
 *   atlas_set_timeline      set the playback clock
 *   atlas_add_layer         attach a 3D-tiles / splat / geojson layer
 *   atlas_auto_compose      auto-sequence media into scenes + camera flights (the "automatic" path)
 *   atlas_get_story         fetch the full story document
 *   atlas_list_stories      list stories
 *   atlas_publish_story     publish and return a shareable viewer URL
 */

import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { canRead, canWrite, isAuthenticated, type AuthContext } from './auth.js';
import { sceneInstantFromTime } from './compose.js';
import type { SuiteConnectors } from './connectors.js';
import { ingest, reconstruct } from './pipeline.js';
import { MAX_DESCRIPTION, MAX_TITLE } from './request-bodies.js';
import { LayerAttribution, LayerFormat } from './schema.js';
import type { Layer, MediaItem, Scene, Story } from './schema.js';
import type { JobStore, StoryStore } from './store.js';
import { listStoriesFor, storyFor } from './story-view.js';
import { VERSION } from './version.js';

export interface AtlasDeps {
  store: StoryStore & JobStore;
  connectors: SuiteConnectors;
  /** Base URL of the published viewer, e.g. https://atlas.ci.computer. */
  viewerBaseUrl: string;
  /** Base URL where story JSON is served, e.g. https://atlas.ci.computer/api. */
  apiBaseUrl: string;
  /**
   * The caller this server instance acts for. Over Streamable HTTP this is the
   * request's verified `req.auth`, so a server is built per request; over stdio
   * it is the local dev subject. Tools are scoped by it — without this every
   * tool ran unscoped, whoever called.
   */
  auth: AuthContext;
}

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}

function err(message: string) {
  return { isError: true, content: [{ type: 'text' as const, text: message }] };
}

const UNAUTHENTICATED =
  'Unauthenticated: this tool needs a verified Companion OIDC subject. Send a valid bearer token.';

const forbidden = (storyId: string) => err(`Forbidden: story ${storyId} does not belong to you.`);

/**
 * Most array elements plus object members one `tools/call` may carry.
 *
 * zod 3 records one issue per failing array element and keeps parsing, so a
 * 1 MiB request of half a million numbers held hundreds of megabytes before
 * any tool ran (GHSA-mrhx-c7xc-m3w5, GHSA-46jr-4wx8-v453). The SDK counts the
 * elements before zod parses and refuses the call above this. The largest real
 * input is a list of media sources: `atlas_query_memory` returns at most 500.
 *
 * This covers tool arguments only, on both transports. The SDK parses the rest
 * of every request with its own schemas first, so over HTTP the whole body is
 * bounded before the SDK sees it (see mcp-http.ts).
 */
export const MCP_MAX_TOOL_INPUT_ELEMENTS = 10_000;

export function createAtlasMcpServer(deps: AtlasDeps): McpServer {
  const { store, connectors, viewerBaseUrl, apiBaseUrl, auth } = deps;
  const server = new McpServer(
    { name: 'companion-atlas', version: VERSION },
    { maxToolInputElements: MCP_MAX_TOOL_INPUT_ELEMENTS },
  );

  /**
   * Load a story this caller may modify, or the refusal to return in its place.
   * Mirrors the REST API's not_found-then-forbidden ordering.
   */
  async function writable(storyId: string): Promise<{ story: Story } | { refusal: ReturnType<typeof err> }> {
    if (!isAuthenticated(auth)) return { refusal: err(UNAUTHENTICATED) };
    const story = await store.getStory(storyId);
    if (!story) return { refusal: err(`No such story: ${storyId}`) };
    if (!canWrite(story.access?.oidcSubject, auth)) return { refusal: forbidden(storyId) };
    return { story };
  }

  server.registerTool(
    'atlas_create_story',
    {
      title: 'Create story',
      description: 'Create a new, empty 4D scrapbook story and return its id.',
      inputSchema: {
        title: z.string().min(1).max(MAX_TITLE).describe('Human-readable story title'),
        description: z.string().max(MAX_DESCRIPTION).optional(),
        author: z.string().max(MAX_TITLE).optional()
      }
    },
    async ({ title, description, author }) => {
      if (!isAuthenticated(auth)) return err(UNAUTHENTICATED);
      const story = await store.createStory({
        title,
        description,
        author: author ?? auth.subject,
        // Ownership comes from the verified subject, never the `author` string
        // a caller supplies — that is a display name, not an identity.
        access: { visibility: 'private', oidcSubject: auth.subject }
      });
      return ok({ storyId: story.id, story });
    }
  );

  server.registerTool(
    'atlas_query_memory',
    {
      title: 'Query CI-Server memory',
      description:
        'Search the user\'s CI-Server memory for geotagged media to seed a story. Returns memory references you can pass to atlas_ingest_media.',
      inputSchema: {
        text: z.string().optional(),
        bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
        timeRange: z.object({ start: z.string(), stop: z.string() }).optional(),
        limit: z.number().int().positive().max(500).optional()
      }
    },
    async (q) => {
      if (!isAuthenticated(auth)) return err(UNAUTHENTICATED);
      // Query CI-Server as the caller, not as the service account.
      const refs = await connectors.memory.query(q, auth.token);
      return ok({ count: refs.length, memories: refs, configured: connectors.memory.configured });
    }
  );

  server.registerTool(
    'atlas_ingest_media',
    {
      title: 'Ingest media',
      description:
        'Ingest one or more images, an image set, or a video (object-store URLs or ci-memory:// refs). Extracts GPS + capture time and, when reconstruct is set, kicks off a 3D reconstruction job (photogrammetry or gaussian splat).',
      inputSchema: {
        storyId: z.string(),
        sources: z.array(z.string()).min(1).describe('URLs or ci-memory://<id> references'),
        reconstruct: z.enum(['none', 'photogrammetry', 'gaussian-splat', 'auto']).optional(),
        defaultLocation: z.object({ lat: z.number(), lon: z.number() }).optional()
      }
    },
    async ({ storyId, sources, reconstruct: backend, defaultLocation }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;

      const { media } = await ingest({ sources, hints: { defaultLocation } });
      if (!(await store.addMedia(storyId, media))) return err(`No such story: ${storyId}`);

      let job: string | undefined;
      if (backend && backend !== 'none') {
        const j = await reconstruct({ storyId, mediaIds: media.map((m) => m.id), backend }, store);
        job = j.id;
      }
      return ok({ mediaIds: media.map((m) => m.id), media, reconstructJob: job });
    }
  );

  server.registerTool(
    'atlas_get_job',
    {
      title: 'Get job',
      description: 'Poll the status of an ingest / reconstruction / tiling job.',
      inputSchema: { jobId: z.string() }
    },
    async ({ jobId }) => {
      if (!isAuthenticated(auth)) return err(UNAUTHENTICATED);
      const job = await store.get(jobId);
      if (!job) return err(`No such job: ${jobId}`);
      if (job.storyId) {
        const story = await store.getStory(job.storyId);
        if (story && !canRead(story.access?.visibility, story.access?.oidcSubject, auth)) {
          return forbidden(job.storyId);
        }
      }
      return ok(job);
    }
  );

  server.registerTool(
    'atlas_add_scene',
    {
      title: 'Add scene',
      description:
        'Append a narrative scene (a scrapbook page / timeline keyframe). Provide a camera target, or reference media whose location frames the shot.',
      inputSchema: {
        storyId: z.string(),
        title: z.string(),
        narrative: z.string().optional(),
        time: z.string().optional().describe('ISO-8601 instant for this scene'),
        camera: z
          .object({
            lat: z.number(),
            lon: z.number(),
            range: z.number().optional(),
            pitch: z.number().optional(),
            heading: z.number().optional()
          })
          .optional(),
        mediaIds: z.array(z.string()).optional()
      }
    },
    async ({ storyId, title, narrative, time, camera, mediaIds }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;
      const scene: Scene = {
        id: `scene_${crypto.randomUUID()}`,
        title,
        narrative,
        time,
        camera: camera
          ? { location: { lat: camera.lat, lon: camera.lon }, range: camera.range, pitch: camera.pitch, heading: camera.heading }
          : undefined,
        mediaIds,
        transition: { kind: 'fly', durationMs: 1800 }
      };
      const added = await store.addScene(storyId, scene);
      return added ? ok({ sceneId: added.id, scene: added }) : err(`No such story: ${storyId}`);
    }
  );

  server.registerTool(
    'atlas_set_timeline',
    {
      title: 'Set timeline',
      description: 'Set the story playback clock (start, stop, speed multiplier, loop).',
      inputSchema: {
        storyId: z.string(),
        start: z.string(),
        stop: z.string(),
        multiplier: z.number().optional(),
        loop: z.boolean().optional()
      }
    },
    async ({ storyId, start, stop, multiplier, loop }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;
      // Merge, don't replace. `multiplier`/`loop` are optional, so retiming a
      // story without restating them used to write `undefined` over whatever an
      // earlier tool call authored — an agent that set loop, then adjusted the
      // window, silently lost the loop.
      const updated = await store.updateStory(storyId, ({ timeline }) => ({
        timeline: {
          ...timeline,
          start,
          stop,
          ...(multiplier !== undefined ? { multiplier } : {}),
          ...(loop !== undefined ? { loop } : {}),
        },
      }));
      return updated ? ok({ timeline: updated.timeline }) : err(`No such story: ${storyId}`);
    }
  );

  server.registerTool(
    'atlas_add_layer',
    {
      title: 'Add layer',
      description:
        'Attach a 3D-tiles, gaussian-splat, terrain, imagery, or geojson layer to the story. Pass `attribution` whenever the source licence requires credit (OpenStreetMap/ODbL, EOX and CARTO/CC BY, OpenSeaMap/CC BY-SA all do) — a layer without it cannot be displayed lawfully.',
      inputSchema: {
        storyId: z.string(),
        kind: z.enum(['imagery', 'terrain', '3d-tiles', 'gaussian-splat', 'geojson', 'model', 'pin']),
        name: z.string().optional().describe('Human-readable label for layer pickers'),
        uri: z.string().optional(),
        format: LayerFormat.optional().describe('Wire format of `uri`, when it is not inferable by convention'),
        attribution: LayerAttribution.optional().describe('Source credit required by the layer\'s licence'),
        availability: z.object({ start: z.string(), stop: z.string() }).optional(),
        opacity: z.number().min(0).max(1).optional(),
        visible: z.boolean().optional().describe('Initial on/off state in the viewer (omitted = shown)'),
        order: z.number().optional().describe('Draw order; lower renders beneath')
      }
    },
    async ({ storyId, kind, name, uri, format, attribution, availability, opacity, visible, order }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;
      const layer: Layer = {
        id: `layer_${crypto.randomUUID()}`,
        kind,
        name,
        uri,
        format,
        attribution,
        availability,
        opacity,
        visible,
        order
      };
      const updated = await store.addLayer(storyId, layer);
      return updated ? ok({ layerId: layer.id, layers: updated.layers }) : err(`No such story: ${storyId}`);
    }
  );

  server.registerTool(
    'atlas_auto_compose',
    {
      title: 'Auto-compose story',
      description:
        'Automatically sequence a story\'s geolocated media into time-ordered scenes with camera flights and a fitted timeline. This is the one-shot "turn my media into a scrapbook map" path.',
      inputSchema: { storyId: z.string() }
    },
    async ({ storyId }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;
      const story = gate.story;

      const located = story.media.filter((m): m is MediaItem & { location: NonNullable<MediaItem['location']> } => !!m.location);
      if (located.length === 0) return err('No geolocated media to compose. Ingest media with GPS first.');

      const ordered = [...located].sort(
        (a, b) => sceneInstantFromTime(a.capturedAt) - sceneInstantFromTime(b.capturedAt)
      );

      const scenes: Scene[] = ordered.map((m, i) => ({
        id: `scene_auto_${i}`,
        title: m.caption ?? `Stop ${i + 1}`,
        narrative: m.caption,
        time: m.capturedAt,
        camera: { location: { lat: m.location.lat, lon: m.location.lon }, pitch: -40, range: 2600 },
        mediaIds: [m.id],
        transition: { kind: 'fly', durationMs: 1800 }
      }));

      const times = ordered.map((m) => m.capturedAt).filter((t): t is string => !!t);
      const updated = await store.updateStory(storyId, {
        scenes,
        // One date is no span to play, so the story then keeps the clock it has.
        ...(times.length >= 2 ? { timeline: { start: times[0], stop: times[times.length - 1], multiplier: 600, loop: true } } : {}),
      });
      if (!updated) return err(`No such story: ${storyId}`);
      return ok({ sceneCount: scenes.length, timeline: updated.timeline, story: updated });
    }
  );

  server.registerTool(
    'atlas_get_story',
    {
      title: 'Get story',
      description: 'Return the full story document.',
      inputSchema: { storyId: z.string() }
    },
    async ({ storyId }) => {
      const story = await store.getStory(storyId);
      if (!story) return err(`No such story: ${storyId}`);
      if (!canRead(story.access?.visibility, story.access?.oidcSubject, auth)) return forbidden(storyId);
      return ok(storyFor(auth, story));
    }
  );

  server.registerTool(
    'atlas_list_stories',
    {
      title: 'List stories',
      description:
        'List your stories and the public ones, the latest change first (id, title, scene count, updatedAt). Up to 100 at a time.',
      inputSchema: {
        after: z.string().optional().describe('For older stories: `<updatedAt>,<id>` of the last one you were given')
      }
    },
    async ({ after }) => ok(await listStoriesFor(auth, store, after))
  );

  server.registerTool(
    'atlas_publish_story',
    {
      title: 'Publish story',
      description:
        'Publish a story and return a shareable web viewer URL. Optionally writes the story back to CI-Server memory and notifies OpenClaw/Hermes.',
      inputSchema: {
        storyId: z.string(),
        visibility: z.enum(['private', 'unlisted', 'public']).optional(),
        notify: z.string().optional().describe('Optional Hermes recipient/channel to deliver the link to')
      }
    },
    async ({ storyId, visibility, notify }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;

      // Publishing changes visibility, not ownership.
      const story = await store.updateStory(storyId, {
        access: {
          visibility: visibility ?? 'unlisted',
          oidcSubject: gate.story.access?.oidcSubject ?? auth.subject
        }
      });
      if (!story) return err(`No such story: ${storyId}`);

      const storyJsonUrl = `${apiBaseUrl}/public/stories/${storyId}`;
      const viewerUrl = `${viewerBaseUrl}/?story=${encodeURIComponent(storyJsonUrl)}`;

      await connectors.memory.saveStory(storyId, viewerUrl, auth.token);
      await connectors.openclaw.notifyStoryReady(storyId, viewerUrl);
      if (notify) await connectors.hermes.deliver(viewerUrl, notify);

      return ok({ viewerUrl, storyJsonUrl, visibility: story.access?.visibility });
    }
  );

  // Read a story as an MCP resource: story://<id>. This must be a
  // `ResourceTemplate` — passing the string 'story://{id}' registers a *fixed*
  // resource at that literal URI, so no real `story://<id>` ever matched it.
  server.registerResource(
    'story',
    new ResourceTemplate('story://{id}', { list: undefined }),
    { title: 'Atlas story', description: 'A companion.atlas/story@1 document.' },
    async (uri: URL, variables) => {
      const id = String(variables.id ?? '');
      const story = await store.getStory(id);
      if (!story) throw new Error(`No such story: ${id}`);
      if (!canRead(story.access?.visibility, story.access?.oidcSubject, auth)) {
        throw new Error(`Forbidden: story ${id} does not belong to you.`);
      }
      const text = JSON.stringify(storyFor(auth, story), null, 2);
      return { contents: [{ uri: uri.href, mimeType: 'application/json', text }] };
    }
  );

  return server;
}
