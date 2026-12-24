/**
 * Publishing a story: who may open it, the links to it, and a copy in the publisher's Companion Memory.
 *
 * Shared by the REST API, the MCP tool and the Worker, so that all three do the same and say what they did.
 */

import { ANONYMOUS, type AuthContext } from './auth.js';
import type { SuiteConnectors } from './connectors.js';
import type { PublishBody } from './request-bodies.js';
import type { Story } from './schema.js';
import type { StoryStore } from './store.js';
import { storyFor } from './story-view.js';

export interface PublishDeps {
  store: StoryStore;
  connectors: SuiteConnectors;
  /** Base URL of the published viewer, e.g. https://atlas.ci.computer. */
  viewerBaseUrl: string;
  /** Base URL where story JSON is served, e.g. https://atlas.ci.computer/api. */
  apiBaseUrl: string;
}

/** Null when the story was deleted in the meantime. */
export async function publishStory(deps: PublishDeps, existing: Story, wanted: PublishBody | null | undefined, auth: AuthContext) {
  const { store, connectors, viewerBaseUrl, apiBaseUrl } = deps;
  // Keep the original owner. Writing the caller's subject unconditionally let a `*`-scoped caller take
  // ownership of somebody else's story by publishing it; only an ownerless story adopts the publisher.
  const story = await store.updateStory(existing.id, {
    access: {
      visibility: wanted?.visibility ?? 'unlisted',
      oidcSubject: existing.access?.oidcSubject ?? auth.subject,
    },
  });
  if (!story) return null;

  const storyJsonUrl = `${apiBaseUrl}/public/stories/${story.id}`;
  const viewerUrl = `${viewerBaseUrl}/?story=${encodeURIComponent(storyJsonUrl)}`;
  const saved = await saveToMemory(connectors.memory, story, viewerUrl, auth.token);
  await connectors.openclaw.notifyStoryReady(story.id, viewerUrl);
  return {
    viewerUrl,
    storyJsonUrl,
    visibility: story.access?.visibility,
    ...saved,
    ...(wanted?.notify ? { notified: await connectors.hermes.deliver(viewerUrl, wanted.notify) } : {}),
  };
}

/** The link works without the copy, so a Memory that is not there does not stop the publishing. */
async function saveToMemory(memory: SuiteConnectors['memory'], story: Story, viewerUrl: string, token: string) {
  if (!memory.configured) {
    return { savedToMemory: false, memoryError: 'This server is not connected to a Companion Memory.' };
  }
  try {
    // What the link shows, without the owner's account id: a copy may be passed on as a file.
    await memory.saveStoryMemory(storyFor(ANONYMOUS, story), viewerUrl, token);
    return { savedToMemory: true };
  } catch (error) {
    return { savedToMemory: false, memoryError: error instanceof Error ? error.message : String(error) };
  }
}
