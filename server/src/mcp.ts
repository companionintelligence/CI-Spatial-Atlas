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
 *   atlas_query_memory      find geotagged photos and videos in Companion Memory to seed one
 *   atlas_list_trips        list the trips that Google Timeline recognized in Companion Memory
 *   atlas_add_journey       add every stop of a trip or a time range from Companion Memory, in one step
 *   atlas_ingest_media      add memories, or image/image-set/video addresses → MediaItems (+ optional 3D reconstruction)
 *   atlas_get_job           poll a reconstruction/ingest job
 *   atlas_add_scene         append a narrative scene (a scrapbook page / keyframe)
 *   atlas_set_timeline      set the playback clock
 *   atlas_add_layer         attach a 3D-tiles / splat / geojson layer
 *   atlas_auto_compose      auto-sequence media into scenes + camera flights (the "automatic" path)
 *   atlas_get_story         fetch the full story document
 *   atlas_list_stories      list stories
 *   atlas_publish_story     publish, return a shareable viewer URL and save a copy to Companion Memory
 */

import { PRIVATE_RADIUS_M } from '@companion-atlas/story';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { canRead, canWrite, isAuthenticated, type AuthContext } from './auth.js';
import { composed, framed } from './compose.js';
import { stopPictures, withJourney } from './journey.js';
import { ingest, reconstruct } from './pipeline.js';
import { publishStory, sharedAfterChange, type PublishDeps } from './publish.js';
import { MAX_DESCRIPTION, MAX_TITLE, MediaSource, PutBack } from './request-bodies.js';
import { Iso8601, LayerAttribution, LayerFormat, TimeInterval } from './schema.js';
import type { Layer, Scene, Story } from './schema.js';
import type { JobStore, StoryStore } from './store.js';
import { listStoriesFor, storyFor } from './story-view.js';
import { VERSION } from './version.js';

export interface AtlasDeps extends PublishDeps {
  store: StoryStore & JobStore;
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
 * zod records one issue per failing array element and keeps parsing, so a
 * 1 MiB request of half a million numbers held hundreds of megabytes before
 * any tool ran (GHSA-mrhx-c7xc-m3w5, GHSA-46jr-4wx8-v453). The SDK counts the
 * elements before zod parses and refuses the call above this. The largest real
 * input is a list of media sources: `atlas_query_memory` returns at most 500,
 * with about ten fields each.
 *
 * This covers tool arguments only, on both transports. The SDK parses the rest
 * of every request with its own schemas first, so over HTTP the whole body is
 * bounded before the SDK sees it (see mcp-http.ts).
 */
export const MCP_MAX_TOOL_INPUT_ELEMENTS = 10_000;

export function createAtlasMcpServer(deps: AtlasDeps): McpServer {
  const { store, connectors, auth } = deps;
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
      title: 'Query Companion Memory',
      description:
        'Search the user\'s Companion Memory for photos and videos with a place, the newest first, to seed a story. Pass `memories` to atlas_ingest_media as they are, so that they keep their place, date and caption. One search goes through 2,000 places at most, with or without a picture. So when older ones are missing, or there are as many as `limit`, ask again with the capturedAt of the oldest one as the stop, and leave out the ones you have.',
      inputSchema: {
        text: z
          .string()
          .optional()
          .describe('Words to search for. Memory looks at its few hundred best matches only, so leave them out to get everything from a time or place'),
        bbox: z
          .tuple([z.number(), z.number(), z.number(), z.number()])
          .optional()
          .describe('[west, south, east, north] in degrees'),
        timeRange: TimeInterval.optional().describe('A stop without a time of day includes all of that day, month or year (UTC)'),
        limit: z.number().int().positive().max(500).optional().describe('100 unless you say otherwise')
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
    'atlas_list_trips',
    {
      title: 'List trips',
      description:
        'List the trips that Google Timeline recognized in the user\'s Companion Memory, the newest first, with their title, place and timeRange. Pass a trip\'s timeRange to atlas_add_journey to make a story of it. A Memory without Google Timeline has none: atlas_add_journey takes any range of days as well.',
      inputSchema: {}
    },
    async () => {
      if (!isAuthenticated(auth)) return err(UNAUTHENTICATED);
      const trips = await connectors.memory.trips(auth.token);
      return ok({
        count: trips.length,
        trips: trips.map(({ id, title, place, location, start, end }) => ({ id, title, place, location, timeRange: { start, stop: end } })),
        configured: connectors.memory.configured
      });
    }
  );

  server.registerTool(
    'atlas_add_journey',
    {
      title: 'Add a journey from Companion Memory',
      description:
        'Add the stops of a trip or of some days to a story in one step, one scene each in time order: every Google Timeline visit, photo, video and other memory with a place that starts in timeRange. Travel between places and the trip itself are no stops. Memories at one place a few minutes apart are one stop. A visit includes photos taken within 300 metres during that visit. The visit shows the first of them. A stop that the story has already is not added again. Give the timeRange of a trip from atlas_list_trips, or any range.',
      inputSchema: {
        storyId: z.string(),
        timeRange: TimeInterval.describe('A stop without a time of day includes all of that day, month or year (UTC)')
      }
    },
    async ({ storyId, timeRange }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;
      const found = await connectors.memory.journey(timeRange, auth.token);
      if (!found) return ok({ added: 0, stops: 0, configured: false });
      // Each picture the way atlas_ingest_media takes a memory, so it keeps its place, date and caption.
      const { media: pictures } = await ingest({
        sources: stopPictures(found.stops, found.media).map(({ uri, kind, thumbnailUri, caption, capturedAt, timeEstimated, location, sourceMemoryId }) => ({
          uri, kind, thumbnailUri, caption, capturedAt, timeEstimated, location, sourceMemoryId
        }))
      });
      const before = gate.story.scenes.length;
      const updated = await store.updateStory(storyId, (story) => withJourney(story, found.stops, pictures));
      if (!updated) return err(`No such story: ${storyId}`);
      return ok({
        added: updated.scenes.length - before,
        stops: found.stops.length,
        // The earliest are missing: ask again for the days before the first stop.
        partial: found.partial,
        sceneCount: updated.scenes.length,
        configured: true,
        ...(await sharedAfterChange(deps, storyId, auth))
      });
    }
  );

  server.registerTool(
    'atlas_ingest_media',
    {
      title: 'Ingest media',
      description:
        'Add photos, image sets and videos to a story: memories from atlas_query_memory as it gave them, or addresses. The files are neither copied nor read, so give the place and date of an address yourself: { uri, location: { lat, lon }, capturedAt }, or one defaultLocation for all. The address of a memory opens for five minutes, and after that only a viewer that is connected to the same Companion Memory shows it. For a story that others open, use addresses that last. reconstruct queues a 3D reconstruction (photogrammetry or gaussian splat). Nothing works on that queue yet, so do not wait for the job.',
      inputSchema: {
        storyId: z.string(),
        sources: z.array(MediaSource).min(1).describe('Memories, or addresses of files'),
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
      return ok({ mediaIds: media.map((m) => m.id), media, reconstructJob: job, ...(await sharedAfterChange(deps, storyId, auth)) });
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
        time: Iso8601.optional().describe('ISO-8601 instant for this scene, e.g. 2026-03-14T09:00:00Z'),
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
      const added = await store.addScene(storyId, framed(scene, gate.story.media));
      return added ? ok({ sceneId: added.id, scene: added, ...(await sharedAfterChange(deps, storyId, auth)) }) : err(`No such story: ${storyId}`);
    }
  );

  server.registerTool(
    'atlas_set_timeline',
    {
      title: 'Set timeline',
      description: 'Set the story playback clock (start, stop, speed multiplier, loop).',
      inputSchema: {
        storyId: z.string(),
        start: Iso8601,
        stop: Iso8601,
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
        availability: TimeInterval.optional(),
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
        'Automatically sequence a story\'s geolocated media into time-ordered scenes with camera flights. This is the one-shot "turn my media into a scrapbook map" path. Scenes that you or a person added stay as they are, and media in one of them do not get a second scene. The clock stays as well. A story without one plays from its first date to its last.',
      inputSchema: { storyId: z.string() }
    },
    async ({ storyId }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;

      if (!gate.story.media.some((item) => item.location)) {
        return err('No media with a place to compose. Ingest memories from atlas_query_memory as it gives them, or say where each file belongs.');
      }
      const updated = await store.updateStory(storyId, composed);
      if (!updated) return err(`No such story: ${storyId}`);
      const { shared } = await sharedAfterChange(deps, storyId, auth);
      // Checking it may have changed what the story keeps about home and work, which its owner sees.
      const story = shared ? (await store.getStory(storyId)) ?? updated : updated;
      return ok({ sceneCount: story.scenes.length, timeline: story.timeline, story, ...(shared ? { shared } : {}) });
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
        'Publish a story and return a shareable web viewer URL. Saves a copy of what the link shows to the user\'s Companion Memory as well: savedToMemory says whether that worked and memoryError why not. It sends the link to nobody, so give it to the user. ' +
        `Whoever opens the link sees the story without the stops, photos and pins within ${PRIVATE_RADIUS_M} m of the owner's home and work and its routes stop short of them. ` +
        'Home and work are the known places of kind home or work in the owner\'s Companion Memory, the ones Memory guessed and, once Memory imports Google Timeline with them (Companion-Memory#4132), visits titled exactly Home or Work. ' +
        'leftOut lists what that took out and leftOutNote says it in a sentence: tell the user. To share one of them after all, publish again with its key in putBack. ' +
        'What is added to a published story later (atlas_ingest_media, atlas_add_scene, atlas_auto_compose) is checked then. Those tools answer with shared when the link leaves something out. What could not be checked stays off the link (notChecked). Layers (atlas_add_layer) are shared as they are: Atlas does not check them. ' +
        'Only the owner\'s Memory is asked. When it is connected but cannot say where home and work are, nothing is published and the answer says why. Tell the user. Only when they then say to publish without the check, publish again with homeAndWorkUnchecked: true.',
      inputSchema: {
        storyId: z.string(),
        visibility: z
          .enum(['private', 'unlisted', 'public'])
          .optional()
          .describe('unlisted (the default) opens for everyone who has the link, public is also in the list of stories'),
        notify: z.string().optional().describe('Whom to send the link to. Not possible yet: the answer then says notified: false'),
        putBack: PutBack.optional().describe(
          'Keys from leftOut that the user chose to share after all. Replaces the list from the last time; without it, that list stays. [] leaves everything out again.',
        ),
        homeAndWorkUnchecked: z.boolean().optional().describe(
          'Publish even though Memory could not say where home and work are, so the link may show them. Only for the owner and only when the user said so after being told.',
        ),
      }
    },
    async ({ storyId, visibility, notify, putBack, homeAndWorkUnchecked }) => {
      const gate = await writable(storyId);
      if ('refusal' in gate) return gate.refusal;
      const published = await publishStory(deps, gate.story, { visibility, notify, putBack, homeAndWorkUnchecked }, auth);
      if (!published) return err(`No such story: ${storyId}`);
      return 'refused' in published ? err(published.refused.message) : ok(published);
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
