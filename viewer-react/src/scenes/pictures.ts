/**
 * What the scenes of a deck show, found again as the scrapbook finds what is in it (`scrapbook/book.ts`): in a newer
 * version of its file, and beside another story that has the same ids.
 */
import { itemInstant, shownIn, storyEntities, type Scene, type Story } from '@companion-atlas/story';
import { itemAnchor } from '../authoring/draft.js';
import type { FileNames } from '../interop/fileNames.js';
import { showing } from '../interop/ownIds.js';
import { entryFor, placed, upToDate, type Entry, type OnMap } from '../scrapbook/book.js';

/** All that scenes can show on this map. */
export const showable = (story: Story, names: FileNames): OnMap => ({
  memories: storyEntities(story).map((item) => {
    const timeMs = itemInstant(item);
    return { id: item.id, title: item.title, ...itemAnchor(item), timeMs, undated: !Number.isFinite(timeMs) };
  }),
  covered: new Map(), names, drafts: [],
});

/** A deck as it is kept. */
export interface Deck {
  scenes: Scene[];
  /**
   * What things from opened files were when they were last on the map. The scenes have their exact names. Those of
   * version 0.3.4 and earlier keep the ids that places of map files had then (`guessed`), so that it can still read them.
   */
  shows: readonly Entry[];
}

/** Each for itself: two scenes can show the same thing, one by the name that it had in an older version of its file. */
const each = (shows: Deck['shows']): { entries: Entry[] }[] => shows.map((entry) => ({ entries: [entry] }));

/** The scenes with the ids that what they show has on the map now. */
export function scenesOn({ scenes, shows }: Deck, map?: OnMap): Scene[] {
  if (!map) return scenes;
  const on = new Map(each(shows).flatMap((one) => [...placed(one, map)]));
  const then = shows.flatMap(({ id, from }) => (from?.guessed ? [[from.guessed, on.get(id) ?? id] as const] : []));
  return showing(scenes, new Map([...map.names.ids, ...then, ...on]));
}

/** The deck to keep of scenes that somebody has just changed, or that are on a new map. `before` is what it was. */
export function deckOf(scenes: Scene[], before: Deck, map?: OnMap): Deck {
  if (!map) return { scenes, shows: before.shows };
  const entries = new Map(before.shows.map((entry) => [entry.id, entry]));
  const noted = new Set(before.shows.flatMap(({ id, from }) => [id, from?.guessed]));
  const had = new Map(before.scenes.map((scene) => [scene.id, shownIn([scene])]));
  const named = scenes.map((scene) => {
    const exact = new Map<string, string>();
    for (const id of shownIn([scene])) {
      if (!had.get(scene.id)?.has(id)) {
        const entry = entryFor(id, map);
        if (entry.from && !entries.has(entry.id)) entries.set(entry.id, entry);
        exact.set(id, entry.id);
      } else if (!noted.has(id) && !map.names.under.has(id)) {
        // It keeps its id, which can be of something in a story that is not open.
        const entry = entryFor(map.names.ids.get(id) ?? '', map);
        if (entry.from) entries.set(entry.id, { ...entry, from: { ...entry.from, guessed: id } });
      }
    }
    return showing([scene], exact)[0]!;
  });
  return { scenes: named, shows: each([...entries.values()]).flatMap((one) => upToDate(one, map).entries) };
}

/** Without what no scene shows any more. */
export function inUse({ scenes, shows }: Deck): readonly Entry[] {
  const ids = shownIn(scenes);
  return shows.filter(({ id, from }) => ids.has(id) || ids.has(from?.guessed ?? ''));
}
