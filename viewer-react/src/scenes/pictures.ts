/**
 * What the scenes of a deck show, found again as the scrapbook finds what is in it (`scrapbook/book.ts`): in a newer
 * version of its file, and beside another story that has the same ids.
 */
import { itemInstant, storyEntities, type Scene, type Story } from '@companion-atlas/story';
import { itemAnchor } from '../authoring/draft.js';
import type { FileNames } from '../interop/fileNames.js';
import { showing } from '../interop/ownIds.js';
import { entryFor, placed, upToDate, type Entry, type OnMap } from '../scrapbook/book.js';

/** All that scenes can show on this map. It is looked at only for a scene that shows something from a file. */
export function showable(story: Story, names: FileNames): OnMap {
  let memories: OnMap['memories'] | undefined;
  return {
    get memories() {
      return memories ??= storyEntities(story).map((item) => {
        const timeMs = itemInstant(item);
        return { id: item.id, title: item.title, ...itemAnchor(item), timeMs, undated: !Number.isFinite(timeMs) };
      });
    },
    covered: new Map(), names, drafts: [],
  };
}

/** A deck as it is kept. */
export interface Deck {
  scenes: Scene[];
  /** What things from opened files were when somebody last changed the deck. The scenes have their exact names. */
  shows: readonly Entry[];
}

const shownIn = (scenes: readonly Scene[]): Set<string> =>
  new Set(scenes.flatMap(({ itemIds = [], items = [], mediaIds = [] }) => [...itemIds, ...items, ...mediaIds]));

/** The scenes with the ids that what they show has on the map now. */
export const onMap = ({ scenes, shows }: Deck, map?: OnMap): Scene[] =>
  map ? showing(scenes, new Map([...map.names.ids, ...placed({ entries: shows }, map)])) : scenes;

/** The deck to keep of scenes that somebody has just changed. */
export function deckOf(scenes: Scene[], shows: readonly Entry[], map?: OnMap): Deck {
  if (!map) return { scenes, shows };
  const entries = new Map(shows.map((entry) => [entry.id, entry]));
  const exact = new Map<string, string>();
  for (const id of shownIn(scenes)) {
    const entry = entryFor(id, map);
    if (!entry.from) continue;
    entries.set(entry.id, entry);
    exact.set(id, entry.id);
  }
  return { scenes: showing(scenes, exact), shows: upToDate({ entries: [...entries.values()] }, map).entries };
}

/** The story with what its scenes show on this map. In a file of its own, or in a Memory, they would have no pictures without it. */
export function withPictures(story: Story, map: Story | null): Story {
  const ids = shownIn(story.scenes);
  const has = new Set([...story.items ?? [], ...story.media ?? []].map(({ id }) => id));
  const missing = <Thing extends { id: string }>(things: Thing[] = []) => things.filter(({ id }) => ids.has(id) && !has.has(id));
  const [items, media] = [missing(map?.items), missing(map?.media)];
  if (!items.length && !media.length) return story;
  return { ...story, items: [...story.items ?? [], ...items], media: [...story.media ?? [], ...media] };
}

/** Without what no scene shows any more. */
export function inUse({ scenes, shows }: Deck): readonly Entry[] {
  const ids = shownIn(scenes);
  return shows.filter(({ id }) => ids.has(id));
}
