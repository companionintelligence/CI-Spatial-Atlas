import type { Scene, Story } from '@companion-atlas/story';

interface Named { id: string }

/** What each id on the map stands for. */
export interface TakenIds {
  items: Map<string, Named>;
  scenes: Map<string, Named>;
}

const byId = (things: readonly Named[]) => new Map(things.map((thing) => [thing.id, thing]));

export const idsOf = (items: readonly Named[] = [], scenes: readonly Named[] = []): TakenIds =>
  ({ items: byId(items), scenes: byId(scenes) });

/** The same text for the same content, whatever order its fields are in, and whenever a Memory signed its links. */
const content = (thing: unknown): string => JSON.stringify(thing, (_key, value: unknown) => {
  if (typeof value === 'string') return value.includes('X-Amz-Signature=') ? value.split('?')[0] : value;
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)))
    : value;
});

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

/** Notes what `things` stand for, and gives a new id for each one whose id already stands for something else. */
function newIds(things: readonly Named[], taken: Map<string, Named>, suffix: string): Map<string, string> {
  const changed = new Map<string, string>();
  for (const thing of things) {
    const known = taken.get(thing.id);
    if (!known) taken.set(thing.id, thing);
    // Compared only now: the text of a long track is large.
    else if (known !== thing && content(known) !== content(thing)) changed.set(thing.id, `${thing.id}-${suffix}`);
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
 */
export function withOwnIds(story: Story, taken: TakenIds, suffix: string): Story {
  const items = newIds([...story.items ?? [], ...story.media ?? []], taken.items, suffix);
  const renamed = <T extends Named>(thing: T): T =>
    items.has(thing.id) ? { ...thing, id: items.get(thing.id)! } : thing;
  // Before the scenes are compared: one that shows a renamed item is no longer the same scene.
  const shown = showing(story.scenes, items);
  const scenes = newIds(shown, taken.scenes, suffix);
  if (!items.size && !scenes.size) return story;

  // `changedIds` counts on the order staying the same.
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

/** The new ids that `withOwnIds` gave, by what they were. */
export function changedIds(story: Story, own: Story): Map<string, string> {
  const listed = ({ items = [], media = [], scenes }: Story) => [...items, ...media, ...scenes].map(({ id }) => id);
  const now = story === own ? [] : listed(own);
  return new Map(now.length ? listed(story).map((id, i) => [id, now[i]!] as const).filter(([was, is]) => was !== is) : []);
}
