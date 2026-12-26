import { storyEntities, type Scene, type Story } from '@companion-atlas/story';

interface Named { id: string }

/** What each id on the map stands for. */
export interface TakenIds {
  items: Map<string, Named>;
  scenes: Map<string, Named>;
}

const byId = (things: readonly Named[]) => new Map(things.map((thing) => [thing.id, thing]));

export const idsOf = (items: readonly Named[] = [], scenes: readonly Named[] = []): TakenIds =>
  ({ items: byId(items), scenes: byId(scenes) });

/** The same text for the same content, whatever order its fields are in, wherever it was saved, and whenever a Memory signed its links. */
export const content = (thing: unknown): string => JSON.stringify(thing, (key, value: unknown) => {
  if (typeof value === 'string') return value.includes('X-Amz-Signature=') ? value.split('?')[0] : value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const fields = Object.entries(value).filter(([name]) => name !== 'sourceId').sort(([a], [b]) => (a < b ? -1 : 1));
  // A map that is exported while it lies over a Memory has nothing but the id of its event for most things.
  return key === 'source' && !fields.length ? undefined : Object.fromEntries(fields);
});

/** A photo in the media of a story is an item in an export of a map that this story lay on. */
const asItem = (thing: Named): Named => ('kind' in thing ? storyEntities({ media: [thing] } as unknown as Story)[0] ?? thing : thing);
export const isSame = (a: Named, b: Named): boolean =>
  content(a) === content(b) || ('kind' in a !== 'kind' in b && content(asItem(a)) === content(asItem(b)));

/** The scenes with the new ids of what they show. One that shows none of it stays the same object. */
export function showing(scenes: Scene[], ids: ReadonlyMap<string, string>): Scene[] {
  const has = (list: string[] = []) => list.some((id) => ids.has(id));
  const listed = (list: string[]) => list.map((id) => ids.get(id) ?? id);
  const shown = scenes.map((scene): Scene => has(scene.itemIds) || has(scene.items) || has(scene.mediaIds) ? {
    ...scene,
    ...(scene.itemIds && { itemIds: listed(scene.itemIds) }),
    ...(scene.items && { items: listed(scene.items) }),
    ...(scene.mediaIds && { mediaIds: listed(scene.mediaIds) }),
  } : scene);
  return shown.every((scene, i) => scene === scenes[i]) ? scenes : shown;
}

/** The story without older copies of things. `copies` has the id of the thing itself by that of each copy. */
export function withoutCopies(story: Story, copies: ReadonlyMap<string, string>): Story {
  if (!copies.size) return story;
  return { ...story, items: story.items?.filter(({ id }) => !copies.has(id)), scenes: showing(story.scenes, copies) };
}

/**
 * Notes what `things` stand for, and gives a new id for each one whose id already stands for something else.
 *
 * @param others The ids of the other kind before. A scene is in the lists in place of whatever has its id.
 */
function newIds(
  things: readonly Named[], taken: Map<string, Named>, others: ReadonlySet<string>, suffix: string, same?: ReadonlyMap<string, string>,
): Map<string, string> {
  const changed = new Map<string, string>();
  for (const thing of things) {
    const known = taken.get(thing.id);
    if (same?.has(thing.id)) changed.set(thing.id, same.get(thing.id)!);
    else if (!known && !others.has(thing.id)) taken.set(thing.id, thing);
    // Compared only now: the text of a long track is large.
    else if (known !== thing && (!known || !isSame(known, thing))) changed.set(thing.id, `${thing.id}-${suffix}`);
  }
  return changed;
}

/**
 * The story, with new ids where the map already uses its ids for other things.
 *
 * Two people's files can do that: before version 1.0, everybody's first note was `draw-note-1`, and
 * a story written by hand or by an assistant may start with `scene-1`. The later one would take the
 * place of the earlier without a word. Something that is the same in both keeps its id, and so is on
 * the map once.
 *
 * @param same The ids on the map of things in other files that are the same as things in this story.
 */
export function withOwnIds(story: Story, taken: TakenIds, suffix: string, same?: ReadonlyMap<string, string>): Story {
  const [places, stops] = [new Set(taken.items.keys()), new Set(taken.scenes.keys())];
  const items = newIds([...story.items ?? [], ...story.media ?? []], taken.items, stops, suffix, same);
  const renamed = <T extends Named>(thing: T): T =>
    items.has(thing.id) ? { ...thing, id: items.get(thing.id)! } : thing;
  // Before the scenes are compared: one that shows a renamed item is no longer the same scene.
  const shown = showing(story.scenes, items);
  const scenes = newIds(shown, taken.scenes, places, suffix);
  if (!items.size && !scenes.size) return story;

  // `fileNames` counts on the order staying the same.
  return {
    ...story,
    ...(story.items && { items: story.items.map(renamed) }),
    ...(story.media && { media: story.media.map(renamed) }),
    scenes: shown.map((scene) => {
      const from = scene.travelFromPrevious;
      return {
        ...scene,
        id: scenes.get(scene.id) ?? scene.id,
        ...(from && { travelFromPrevious: { ...from, fromId: scenes.get(from.fromId) ?? from.fromId } }),
      };
    }),
  };
}
