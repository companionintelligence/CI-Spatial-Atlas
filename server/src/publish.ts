/**
 * Publishing a story: who may open it, the links to it, and a copy in the publisher's Companion Memory.
 *
 * Shared by the REST API, the MCP tool and the Worker, so that all three do the same and say what they did.
 *
 * Whoever opens the link sees the story without what is near the owner's home and work (`storyFor`). Where
 * those are comes from the owner's Companion Memory when the story is published and stays with the story:
 * the places within 50 km of it and the areas and days that were checked. What is added later somewhere
 * else stays off the link until it is checked too (`sharedAfterChange`). When Memory is there and does not
 * say, nothing is published, unless the owner chose to publish without the check.
 */

import {
  anythingNotChecked, checkedFor, layersLine, leftOutLines, notCheckedLine, placesAnything, placesAround, sharedCopy,
  type Checked, type LeftOut, type NotChecked, type PrivatePlace,
} from '@companion-atlas/story';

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

/** Why the story was left as it was. */
export type RefusedBecause =
  /** Memory is there and did not say where home and work are. */
  | 'home_and_work_unknown'
  /** Somebody other than the owner published a story that nobody checked. Only the owner's Memory can. */
  | 'not_checked_by_owner'
  /** The story was published or made private again while this one waited for Memory. */
  | 'changed_meanwhile';

export interface PublishRefused {
  refused: { error: RefusedBecause; message: string };
}

/** The HTTP status that the REST API and the Worker answer a refusal with. */
export const REFUSED_STATUS: Record<RefusedBecause, 502 | 403 | 409> = {
  home_and_work_unknown: 502,
  not_checked_by_owner: 403,
  changed_meanwhile: 409,
};

/** What a shared story's link leaves out, for its owner. Only what there is. */
export interface LeftOutAnswer {
  leftOut?: LeftOut[];
  leftOutNote?: string;
  putBack?: LeftOut[];
  notChecked?: NotChecked[];
}

const refuse = (error: RefusedBecause, message: string): PublishRefused => ({ refused: { error, message } });

const sentence = (error: unknown) => {
  const said = error instanceof Error ? error.message : String(error);
  return /[.!?]$/.test(said) ? said : `${said}.`;
};

/** The owner, or whoever publishes a story that has none and so becomes it. */
const ownedBy = (story: Story, auth: AuthContext) => !story.access?.oidcSubject || story.access.oidcSubject === auth.subject;

/** Null when the story was deleted in the meantime. */
export async function publishStory(deps: PublishDeps, existing: Story, wanted: PublishBody | null | undefined, auth: AuthContext) {
  const { store, connectors, viewerBaseUrl, apiBaseUrl } = deps;
  const visibility = wanted?.visibility ?? 'unlisted';
  // Making a story private again never waits for Memory.
  const found: Check | PublishRefused = visibility === 'private'
    ? { places: existing.sharing?.places ?? [], checked: existing.sharing?.checked }
    : await homeAndWork(connectors.memory, existing, auth, wanted?.homeAndWorkUnchecked === true);
  if ('refused' in found) return found;

  const putBack = [...new Set(wanted?.putBack ?? existing.sharing?.putBack ?? [])];
  const rev = existing.sharing?.rev ?? 0;
  const sharing: Sharing | undefined = connectors.memory.configured || existing.sharing || putBack.length
    ? { places: found.places, putBack, rev: rev + 1, ...(found.checked ? { checked: found.checked } : {}) }
    : undefined;
  // Only while nobody published the story or made it private since it was read: a publish that waited for
  // Memory would otherwise open a story that was made private meanwhile.
  let moved = false;
  const story = await store.updateStory(existing.id, (current) => {
    if (current.access?.visibility !== existing.access?.visibility || (current.sharing?.rev ?? 0) !== rev) {
      moved = true;
      return {};
    }
    // Keep the original owner. Writing the caller's subject unconditionally let a `*`-scoped caller take
    // ownership of somebody else's story by publishing it; only an ownerless story adopts the publisher.
    return { access: { visibility, oidcSubject: current.access?.oidcSubject ?? auth.subject }, sharing };
  });
  if (!story) return null;
  if (moved) {
    return refuse('changed_meanwhile',
      'Not published. The story was published or made private again while Atlas was checking home and work, so it stays as that left it. Publish it again if you still want to.');
  }

  const storyJsonUrl = `${apiBaseUrl}/public/stories/${story.id}`;
  const viewerUrl = `${viewerBaseUrl}/?story=${encodeURIComponent(storyJsonUrl)}`;
  const saved = await saveToMemory(connectors.memory, story, viewerUrl, auth.token);
  await connectors.openclaw.notifyStoryReady(story.id, viewerUrl);
  return {
    viewerUrl,
    storyJsonUrl,
    visibility: story.access?.visibility,
    ...leftOutOf(story, found.note),
    ...(found.anyway ? { homeAndWorkUnchecked: true } : {}),
    ...saved,
    ...(wanted?.notify ? { notified: await connectors.hermes.deliver(viewerUrl, wanted.notify) } : {}),
  };
}

/**
 * After a shared story changed (media, a stop, composing it again): ask the owner's Memory about what it
 * places now when something there was not checked. Then say what its link leaves out. Nothing for a private
 * story, for one on a server without Memory and for one whose link shows all of it.
 */
export async function sharedAfterChange(
  deps: Pick<PublishDeps, 'store' | 'connectors'>,
  storyId: string,
  auth: AuthContext,
): Promise<{ shared?: LeftOutAnswer }> {
  const { store, connectors } = deps;
  const story = await store.getStory(storyId);
  const checked = story?.sharing?.checked;
  if (!story || !checked || (story.access?.visibility ?? 'private') === 'private') return {};

  let now = story;
  let because = '';
  if (anythingNotChecked(story, checked)) {
    if (!ownedBy(story, auth)) {
      because = 'Only its owner\'s Companion Memory can say where home and work are, so it is checked when the owner changes or publishes the story.';
    } else {
      try {
        const answer = await connectors.memory.privatePlaces(story, auth.token);
        const same = (current: Story) => current.access?.visibility === story.access?.visibility && current.sharing?.rev === story.sharing?.rev
          && JSON.stringify(checkedFor(current)) === JSON.stringify(checkedFor(story));
        // A change that came meanwhile checks again itself.
        if (answer) {
          now = await store.updateStory(storyId, (current) => (same(current) && current.sharing
            ? { sharing: { ...current.sharing, places: placesAround(answer.places, story), checked: checkedFor(story, answer.days) } }
            : {})) ?? story;
        }
      } catch (error) {
        because = `Atlas could not find out from Companion Memory where home and work are: ${sentence(error)}`;
      }
    }
  }
  const answer = leftOutOf(now, now.sharing?.checked && anythingNotChecked(now, now.sharing.checked) ? because : '');
  return Object.keys(answer).length ? { shared: answer } : {};
}

/**
 * What the link leaves out and what the owner put back, when there is any, with `more` to say about it. A
 * story without either answers as before.
 */
function leftOutOf(story: Story, more = ''): LeftOutAnswer {
  const shared = (story.access?.visibility ?? 'private') !== 'private';
  const { leftOut, putBack, notChecked } = sharedCopy(story, story.sharing?.places ?? [], story.sharing?.putBack, {
    checked: story.sharing?.checked,
  });
  const note = [
    ...leftOutLines(leftOut).map(({ text }) => text),
    ...leftOutLines(putBack, true).map(({ text }) => text),
    notCheckedLine(notChecked),
    more,
    shared ? layersLine(story) : '',
  ].filter(Boolean).join(' ');
  return {
    ...(leftOut.length ? { leftOut } : {}),
    ...(note ? { leftOutNote: note } : {}),
    ...(putBack.length ? { putBack } : {}),
    ...(notChecked.length ? { notChecked } : {}),
  };
}

interface Check {
  /** The homes and workplaces near the story. */
  places: PrivatePlace[];
  /** What was checked. Without it (a server without Memory) the link shows all but what is near `places`. */
  checked?: Checked;
  /** Why Memory could not be asked, when the story was published all the same. */
  note?: string;
  /** The owner chose to publish without the check. */
  anyway?: boolean;
}

/**
 * Home and work from the owner's Memory. Memory that is there and does not answer stops the publishing: a
 * link that shows where somebody lives cannot be taken back. A story that places nothing is published all
 * the same and what is added to it later stays off the link until Memory answers.
 */
async function homeAndWork(memory: SuiteConnectors['memory'], story: Story, auth: AuthContext, anyway: boolean): Promise<Check | PublishRefused> {
  const kept = story.sharing;
  if (!memory.configured) return { places: kept?.places ?? [], checked: kept?.checked };
  if (!ownedBy(story, auth)) {
    // Another person's Memory would give their home and not the owner's.
    if (kept?.checked) return { places: kept.places, checked: kept.checked };
    if (!placesAnything(story)) return { places: [], checked: checkedFor(story) };
    return refuse('not_checked_by_owner',
      'Not published. Atlas leaves stops near home and work out of what it shares and only the owner\'s Companion Memory can say where they are. Nobody has checked this story yet. Its owner can publish it.');
  }
  try {
    const answer = await memory.privatePlaces(story, auth.token);
    return { places: placesAround(answer?.places ?? [], story), checked: checkedFor(story, answer?.days) };
  } catch (error) {
    const reason = sentence(error);
    const because = `Atlas could not find out from Companion Memory where home and work are: ${reason}`;
    if (!placesAnything(story)) {
      return { places: kept?.places ?? [], checked: checkedFor(story), note: `${because} Whatever is added to the story with a place stays off the link until it can.` };
    }
    if (anyway) {
      return { places: kept?.places ?? [], checked: checkedFor(story), anyway: true, note: `Published without checking home and work. ${because}` };
    }
    return refuse('home_and_work_unknown',
      `Not published. Atlas leaves stops near home and work out of what it shares. It could not find out from Companion Memory where they are: ${reason} The story is as it was. Try again when Memory answers. The owner can also publish it without the check (homeAndWorkUnchecked).`);
  }
}

/** The link works without the copy, so a copy that could not be saved does not stop the publishing. */
async function saveToMemory(memory: SuiteConnectors['memory'], story: Story, viewerUrl: string, token: string) {
  if (!memory.configured) {
    return { savedToMemory: false, memoryError: 'This server is not connected to a Companion Memory.' };
  }
  try {
    // What the link shows, without the owner's account id: this copy records the link and is read as that.
    await memory.saveStoryMemory(storyFor(ANONYMOUS, story), viewerUrl, token);
    return { savedToMemory: true };
  } catch (error) {
    return { savedToMemory: false, memoryError: error instanceof Error ? error.message : String(error) };
  }
}
