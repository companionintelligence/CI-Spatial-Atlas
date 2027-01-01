/**
 * Publishing a story: who may open it, the links to it, and a copy in the publisher's Companion Memory.
 *
 * Shared by the REST API, the MCP tool and the Worker, so that all three do the same and say what they did.
 *
 * Whoever opens the link sees the story without what is near the owner's home and work (`storyFor`). Where
 * those are comes from Companion Memory when the story is published and stays with the story, so what is
 * added to it later is left out as well. When Memory is there and does not say, nothing is published.
 */

import { leftOutLines, placesAnything, sharedCopy, type LeftOut, type PrivatePlace } from '@companion-atlas/story';

import { ANONYMOUS, type AuthContext } from './auth.js';
import type { SuiteConnectors } from './connectors.js';
import type { PublishBody } from './request-bodies.js';
import type { Sharing, Story } from './schema.js';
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

/** The story was left as it was, because Memory did not say where home and work are. */
export interface PublishRefused {
  refused: { error: 'home_and_work_unknown'; message: string };
}

/** Null when the story was deleted in the meantime. */
export async function publishStory(deps: PublishDeps, existing: Story, wanted: PublishBody | null | undefined, auth: AuthContext) {
  const { store, connectors, viewerBaseUrl, apiBaseUrl } = deps;
  const visibility = wanted?.visibility ?? 'unlisted';
  // Making a story private again never waits for Memory.
  const found = visibility === 'private'
    ? { places: existing.sharing?.places ?? [] }
    : await homeAndWork(connectors.memory, existing, auth.token);
  if ('refused' in found) return found satisfies PublishRefused;

  const putBack = [...new Set(wanted?.putBack ?? existing.sharing?.putBack ?? [])];
  const sharing: Sharing | undefined = found.places.length || putBack.length ? { places: found.places, putBack } : undefined;
  // Keep the original owner. Writing the caller's subject unconditionally let a `*`-scoped caller take
  // ownership of somebody else's story by publishing it; only an ownerless story adopts the publisher.
  const story = await store.updateStory(existing.id, {
    access: {
      visibility,
      oidcSubject: existing.access?.oidcSubject ?? auth.subject,
    },
    sharing,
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
    ...leftOutOf(story),
    ...saved,
    ...(wanted?.notify ? { notified: await connectors.hermes.deliver(viewerUrl, wanted.notify) } : {}),
  };
}

/** What the link leaves out and what the owner put back, when there is any. A story without either answers as before. */
function leftOutOf(story: Story): { leftOut?: LeftOut[]; leftOutNote?: string; putBack?: LeftOut[] } {
  const { leftOut, putBack } = sharedCopy(story, story.sharing?.places ?? [], story.sharing?.putBack);
  const note = [...leftOutLines(leftOut), ...leftOutLines(putBack, true)].map(({ text }) => text).join(' ');
  return {
    ...(leftOut.length ? { leftOut } : {}),
    ...(note ? { leftOutNote: note } : {}),
    ...(putBack.length ? { putBack } : {}),
  };
}

/**
 * Home and work from the publisher's Memory. A server without Memory, or a story that places nothing, keeps
 * what it had. Memory that is there and does not answer stops the publishing: a link that shows where
 * somebody lives cannot be taken back.
 */
async function homeAndWork(
  memory: SuiteConnectors['memory'],
  story: Story,
  token: string,
): Promise<{ places: PrivatePlace[] } | PublishRefused> {
  const kept = { places: story.sharing?.places ?? [] };
  if (!memory.configured || !placesAnything(story)) return kept;
  try {
    return { places: (await memory.privatePlaces(story, token)) ?? kept.places };
  } catch (error) {
    const said = error instanceof Error ? error.message : String(error);
    const reason = /[.!?]$/.test(said) ? said : `${said}.`;
    return {
      refused: {
        error: 'home_and_work_unknown',
        message: `Not published. Atlas leaves stops near home and work out of what it shares. It could not find out from Companion Memory where they are: ${reason} The story is as it was. Try again when Memory answers.`,
      },
    };
  }
}

/** The link works without the copy, so a copy that could not be saved does not stop the publishing. */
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
