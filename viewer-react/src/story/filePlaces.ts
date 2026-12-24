import { storyEntities, type GeoPoint, type Item, type Place, type Story } from '@companion-atlas/story';
import { cropNoteLabel, itemAnchor } from '../authoring/draft.js';
import { authoredItems, isUniqueId } from '../authoring/store.js';
import { idsOf, withOwnIds } from '../interop/ownIds.js';
import type { AtlasMemory } from '../model/atlasModel.js';

/**
 * Something from a file, or from somebody's story, that is no memory: a line, an area, a track, or a point
 * that says nothing. Map files are full of them. On the globe it can be pressed, it is in the list of
 * places and in the search, and its card shows the name and the text that the file has for it.
 * A place without a date is a memory, and has its pin from here.
 */
export interface FilePlace extends Place { name: string; item: Item }

const KIND: Partial<Record<Item['type'], string>> = {
  marker: 'Pin', note: 'Note', line: 'Line', polygon: 'Area', track: 'Track',
};

export const isFilePlace = (place: Place | null | undefined): place is FilePlace => !!place && 'item' in place;
export const kindOfPlace = (place: FilePlace): string => KIND[place.item.type]!;
const withText = (kind: string, text?: string): string => {
  const first = text?.trim().split('\n', 1)[0];
  return first ? `${kind} · ${cropNoteLabel(first, 80)}` : kind;
};
/** One line for a list: what it is, and how its text begins. */
export const placeLine = (place: FilePlace): string => withText(kindOfPlace(place), place.description);
/** The same for a memory that has no date. */
export const undatedLine = ({ itemType, narrative }: Pick<AtlasMemory, 'itemType' | 'narrative'>): string =>
  withText(itemType === 'marker' ? 'Pin' : itemType === 'photo' ? 'Photo' : itemType === 'video' ? 'Video' : 'Memory', narrative);
/** Where and when a memory was. Where nothing on the map has a date, what it is instead. */
export const memoryLine = (memory: AtlasMemory, place = memory.place): string =>
  [place, memory.whenDate || undatedLine(memory)].filter(Boolean).join(' · ');

const middle = <T>(path: readonly T[]): T | undefined => path[Math.floor(path.length / 2)];

/** On the line itself, where the middle of a loop or a bend would lie beside it. */
const anchor = (item: Item): GeoPoint | null | undefined =>
  item.type === 'track' ? middle(item.path) : item.type === 'line' ? middle(item.positions) : itemAnchor(item);

function dateOf(item: Item): string | undefined {
  const { time } = item;
  if (typeof time === 'string') return time;
  return time?.at ?? time?.start ?? (item.type === 'track' ? item.path[0]?.time : undefined);
}

/** The places of `story` whose ids are in `ids`: the ones no memory stands for. */
export function filePlaces(story: Story, ids: readonly string[]): FilePlace[] {
  const left = new Set(ids);
  // The marker of a sound carries the address of its file, where others have their text.
  const sounds = new Map((story.media ?? []).flatMap((media) =>
    media.kind === 'audio' ? [[media.id, media.description] as const] : []));
  const places: FilePlace[] = [];
  for (const item of storyEntities(story)) {
    const kind = KIND[item.type];
    const at = kind && left.has(item.id) ? anchor(item) : null;
    if (!kind || !at) continue;
    left.delete(item.id);
    const text = (item.type === 'note' ? item.text : sounds.has(item.id) ? sounds.get(item.id) : item.description)?.trim();
    const name = item.title?.trim() || (item.type === 'note' && text ? cropNoteLabel(text.split('\n', 1)[0]!, 40) : '') || kind;
    places.push({
      id: item.id, item, name, latitude: at.lat, longitude: at.lon,
      description: text && text !== name ? text : undefined,
      visitStats: { visitCount: 0, lastVisitAt: dateOf(item) },
    });
  }
  return places;
}

/** Whether an event of a Memory is this drawing, saved there. */
function isSaved(drawing: Item, event: Item): boolean {
  if (!event.source?.sourceId?.endsWith(`:${drawing.id}`)) return false;
  if (isUniqueId(drawing.id)) return true;
  const [here, there] = [itemAnchor(drawing), itemAnchor(event)];
  return !!here && !!there && Math.abs(here.lat - there.lat) < 1e-6 && Math.abs(here.lon - there.lon) < 1e-6;
}

/**
 * What comes from a Memory, such as a saved journey, without the drawings that this device has: the
 * drawing tools show those and save them again. Everything else was drawn on another device.
 */
export function withoutDrawn(story: Story, drawn: readonly Item[]): Story {
  if (!drawn.length || !story.items?.length) return story;
  const here = new Set(drawn.map((item) => item.id));
  const without = (from: Story, mine: (item: Item) => boolean): Story =>
    from.items!.some(mine) ? { ...from, items: from.items!.filter((item) => !mine(item)) } : from;
  // Changed since it was saved or not, it is the same drawing.
  const others = without(story, (item) =>
    (here.has(item.id) && isUniqueId(item.id)) || drawn.some((drawing) => isSaved(drawing, item)));
  return without(withOwnIds(others, idsOf(drawn), 'saved'), (item) => here.has(item.id));
}

/**
 * The ids of what the story holds and the drawing tools draw as well: a copy of one's own drawings in an
 * opened export, and what the tools have taken over from somebody's story (`taken`).
 */
export function drawnByTools(story: Story, drawn: readonly Item[], taken: Story | null): Set<string> {
  const ids = new Set(taken ? authoredItems(taken).map((item) => item.id) : []);
  if (!drawn.length) return ids;
  const mine = new Set(drawn.map((item) => item.id));
  // A file can use the id of a drawing for something else, which keeps its place on the map.
  for (const { id } of storyEntities(withOwnIds(story, idsOf(drawn), 'file'))) if (mine.has(id)) ids.add(id);
  return ids;
}

/** Whether "What's shown" leaves an item out. The way of a track is one of the outlines there. */
export const isHidden = (item: Item, hidden: ReadonlySet<string>): boolean =>
  item.type !== 'photo' && item.type !== 'video' && hidden.has(item.type === 'track' ? 'line' : item.type);
