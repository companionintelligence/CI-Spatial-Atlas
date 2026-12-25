/**
 * Holds the files the user has imported and merges them into the story the
 * renderers draw.
 *
 * On someone's own map (`story/myMap.ts`) the files are part of the map, so they
 * are kept on this device and come back the next time. Over a connected Memory or
 * a linked story they stay **in memory only**: putting them into that Memory is a
 * deliberate act with a visible button, not something an import does behind the
 * user's back.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  STORY_SCHEMA_ID, sceneHighlightIds, sceneNarrative, storyEntities, timelineBounds, type Item, type Layer, type Story,
} from '@companion-atlas/story';
import { placeInView } from '../authoring/camera.js';
import { itemAnchor } from '../authoring/draft.js';
import { overMemory } from '../memory/export.js';
import { localStoryBase, OWN_MAP } from '../story/localStory.js';
import { dropFile, keepFile, keptFiles } from '../story/myMap.js';
import { fileNames, nameOfFile, type NamedPart } from './fileNames.js';
import { fileKey, importText, safeIdPrefix, type ImportedFile } from './importFile.js';
import { content, idsOf, isSame, withOwnIds } from './ownIds.js';

export interface ImportedState {
  /** Every item currently merged into the view, in import order. */
  items: Item[];
  /**
   * Data sources the imported files carried (an Atlas story document has them;
   * KML and GeoJSON do not). Kept separate from `items` because they do not
   * belong in `story.items` at all — they go to the layer stack, which is the
   * only thing that can draw, order and credit them. Without this the round trip
   * through our own export format silently lost every layer.
   */
  layers: Layer[];
  /** One entry per file, for the "what did I just add" list. */
  files: ImportedFile[];
  add: (files: ImportedFile[]) => void;
  removeFile: (file: ImportedFile) => void;
  /** These files went to their Companion Memory, so closing Atlas loses nothing. */
  markSaved: (files: readonly ImportedFile[]) => void;
  /** False until the files kept on this device are back. */
  ready: boolean;
}

/** What to keep of a file: its text or, for an uploaded photo, the story item it became. */
const textOf = ({ fileName, text, items }: ImportedFile): string =>
  text ?? JSON.stringify({ schema: STORY_SCHEMA_ID, id: safeIdPrefix(fileName), title: fileName, items, scenes: [] });

/** A kept file as it was when it was added: the story around a photo, named after its file, is only for keeping it. */
function reopen({ fileName, text }: { fileName: string; text: string }): ImportedFile {
  const file = importText(fileName, text);
  return file.story?.title === fileName ? { ...file, format: 'media', story: undefined } : file;
}

/** Each file once. One that is opened again keeps its place. */
const unique = (files: ImportedFile[]): ImportedFile[] => [...new Map(files.map((file) => [file.key, file])).values()];

/** @param kept The files belong to a map kept on this device, not to the story on screen. */
export function useImported(kept = false): ImportedState {
  const [files, setFiles] = useState<ImportedFile[]>([]);
  const [restored, setRestored] = useState(false);
  const unkept = useRef<ImportedFile[]>([]);

  useEffect(() => {
    if (!kept) return;
    let live = true;
    void keptFiles().then((stored) => {
      if (!live) return;
      const opened = stored.map(reopen);
      setFiles((added) => unique([...opened, ...added]));
      setRestored(true);
    });
    return () => { live = false; };
  }, [kept]);

  const add = useCallback((incoming: ImportedFile[]) => {
    const added = incoming.map((file) => ({ ...file, key: file.key ?? fileKey(file.fileName, textOf(file)) }));
    if (kept) unkept.current = [...unkept.current, ...added.filter((f) => !f.error)];
    // Keep the failures: the panel lists them, and a file that failed is
    // exactly the one the user wants to see named. The text is only for storage.
    setFiles((prev) => unique([...prev, ...added.map(({ text: _text, ...file }) => file)]));
  }, [kept]);

  // Kept only now that Atlas has drawn it: a file that stops Atlas must not come back at every start. One that was added
  // since is still to be drawn.
  useEffect(() => {
    const drawn = new Set(files.map((file) => file.key));
    const now = unkept.current.filter((file) => drawn.has(file.key));
    unkept.current = unkept.current.filter((file) => !drawn.has(file.key));
    for (const file of now) {
      void keepFile({ fileName: file.fileName, text: textOf(file) }).then((stored) => {
        if (!stored) setFiles((prev) => prev.map((f) => f.key === file.key ? { ...f, notKept: true } : f));
      });
    }
  }, [files]);

  const removeFile = useCallback((file: ImportedFile) => {
    unkept.current = unkept.current.filter((f) => f.key !== file.key);
    setFiles((prev) => prev.filter((f) => f.key !== file.key));
    if (kept) void dropFile(file);
  }, [kept]);

  const markSaved = useCallback((saved: readonly ImportedFile[]) => {
    const keys = new Set(saved.map((f) => f.key));
    setFiles((prev) => prev.map((f) => keys.has(f.key) ? { ...f, saved: true } : f));
  }, []);

  const items = useMemo(() => files.flatMap((f) => f.items), [files]);
  const layers = useMemo(() => files.flatMap((f) => f.layers ?? []), [files]);

  const ready = !kept || restored;

  return useMemo(() => ({ items, layers, files, add, removeFile, markSaved, ready }),
    [items, layers, files, add, removeFile, markSaved, ready]);
}

/** The places that an older version of their file has as well, unchanged, by their ids, with the ids that they have there. */
function unchanged(maps: readonly NamedPart[]): Map<string, string> {
  const versions = new Map<string, NamedPart[]>();
  for (const map of maps) versions.set(nameOfFile(map.fileName), [...versions.get(nameOfFile(map.fileName)) ?? [], map]);
  const same = new Map<string, string>();
  for (const [older, ...newer] of versions.values()) {
    if (!newer.length) continue;
    const before = new Map<string, string[]>();
    const told = (item: Item) => content({ ...item, id: undefined });
    for (const item of older!.items) before.set(told(item), [...before.get(told(item)) ?? [], item.id]);
    for (const { items } of newer) {
      const left = new Map([...before].map(([text, ids]) => [text, [...ids]]));
      for (const item of items) {
        const id = left.get(told(item))?.shift();
        if (id !== undefined) same.set(item.id, id);
        else before.set(told(item), [...before.get(told(item)) ?? [], item.id]);
      }
    }
  }
  return same;
}

function samePlace(a: Item, b: Item): boolean {
  const [here, there] = [itemAnchor(a), itemAnchor(b)];
  return a.title === b.title && !!here && !!there && Math.abs(here.lat - there.lat) < 1e-6 && Math.abs(here.lon - there.lon) < 1e-6;
}

/** The stops of a journey, as pins. One that shows something with a place needs none: that is on the map already. */
function stopsOf(story: Story, items: readonly Item[]): Item[] {
  const located = new Set(items.filter((item) => 'position' in item && item.position).map((item) => item.id));
  return story.scenes.flatMap((scene): Item[] => {
    const position = placeInView(scene.camera);
    if (!position || sceneHighlightIds(scene).some((id) => located.has(id))) return [];
    return [{
      id: `stop-${scene.id}`, type: 'marker', title: scene.title, description: sceneNarrative(scene), time: scene.time, position,
    }];
  });
}

/** Only the bundled sample can give way to a complete local document, or to
 * someone's own map (`mine`), which can be empty.
 * Other sources keep their own scenes, and the files lie over them. The scenes
 * of a file are pins there. */
export function resolveImportedStory(
  base: Story | null,
  sample: boolean,
  files: readonly ImportedFile[],
  mine = false,
) {
  const read = files.filter((file) => !file.error);
  const local = read.filter(({ items, layers, story }) =>
    items.length || layers?.length || story?.scenes.length || story?.media?.length);
  const hasLocalFiles = local.length > 0;
  const usingLocalStory = sample && (hasLocalFiles || mine);

  /** What the files lie over, unless they are the map themselves. */
  const under = base && !usingLocalStory ? base : null;
  const there = [...under?.items ?? [], ...under?.media ?? []];
  let own = new Set([...there, ...under?.scenes ?? []].map(({ id }) => id));
  // "Import from Memory" brings the stops of a story as pins, and another story can have a stop with the same id.
  const stops = there.flatMap((thing) => thing.id.startsWith('stop-') ? { ...thing, id: thing.id.slice(5) } : []);
  const taken = idsOf(there, [...stops, ...under?.scenes ?? []]);

  const maps = read.flatMap(({ story, fileName, items, key = '' }) => story ? [] : { fileName, key, items });
  const same = unchanged(maps);
  const places = new Map(maps.flatMap((file) => file.items.map((item) => [item.id, item])));
  const { then } = fileNames(maps, own, same);
  /** The places of map files that a story has as well: until version 0.3.4, it was the only way to keep them. */
  const alsoIn = (story: Story) => new Map((story.items ?? []).flatMap((item) => {
    const place = places.get(then.get(item.id) ?? '');
    return place && samePlace(item, place) ? [[item.id, place.id] as const] : [];
  }));
  const parts = read.map(({ story, fileName, items, key = '' }): NamedPart => {
    if (!story) return { fileName, key, items };
    const renamed = withOwnIds(story, taken, key, alsoIn(story));
    const things = renamed === story ? items : storyEntities(renamed);
    return { fileName, key, read: story, story: renamed, items: usingLocalStory ? things : [...things, ...stopsOf(renamed, things)] };
  });
  let names = fileNames(parts, own, same);
  const items = parts.flatMap((part) => part.items).filter(({ id }) => !same.has(id));
  // "Import from Memory" brings places with the ids that they have in their files, and `names` has none for those.
  const over = under && overMemory(under, items, fileNames(parts, undefined, same));
  if (over?.events.size) {
    const { under } = names;
    own = new Set([...own].filter((id) => !over.events.has(id)));
    names = fileNames(parts, own, same);
    // Somebody can have collected the event of a place.
    names = { ...names, under, ids: new Map([...names.ids, ...over.events]) };
  }
  return {
    baseStory: base && (over ? withImported(over.memory, over.things) : ownMap(base, parts, same)),
    /** What the files brought, with the ids that `baseStory` has. Over a Memory, `source` has those of their events there. */
    importedItems: over?.things ?? items,
    /** What the things in the files go by, whatever else is open. */
    names,
    /** How many of the files are stories. */
    stories: parts.filter((part) => part.story).length,
    hasLocalFiles,
    unsavedFiles: local.some((file) => !file.saved),
    usingLocalStory,
  };
}

/** One story file is the map. With other files it still gives its name and its scenes, and several give their scenes. */
function ownMap(base: Story, parts: readonly NamedPart[], same: ReadonlyMap<string, string>): Story {
  const stories = parts.flatMap(({ story }) => story ?? []);
  const [first] = stories;
  if (first && parts.length === 1) return first;
  // The clock has to reach the other files too.
  const map = first && stories.length === 1 ? { ...first, id: OWN_MAP, timeline: undefined } : localStoryBase(base);
  const once = <T extends { id: string }>(things: T[]) => [...new Map(things.map((thing) => [thing.id, thing])).values()];
  const media = once(stories.flatMap(({ media }) => media ?? []));
  const photos = new Map(media.map((photo) => [photo.id, photo]));
  const isPhoto = (item: Item) => photos.has(item.id) && isSame(photos.get(item.id)!, item);
  return withImported({
    ...map,
    items: [],
    media,
    scenes: once(stories.flatMap(({ scenes }) => scenes)),
    // Its media are in the story, and would be drawn twice if they were items as well.
  }, parts.flatMap(({ story, items }) => story ? (story.items ?? []).filter((item) => !isPhoto(item)) : items.filter(({ id }) => !same.has(id))))!;
}

/**
 * Merge imported items into a story for rendering.
 *
 * Returns the original object when there is nothing to merge, so the common
 * case doesn't hand the renderer a new object identity every render — the
 * Cesium viewer rebuilds its CZML data source when the story reference
 * changes, and doing that on every frame would be visible.
 *
 * Two files do not share an id (`fileKey` in `importFile.ts`, and `ownIds.ts`
 * for stories), unless it stands for the same thing in both. So a collision
 * here is something that is on the map already, and this draws it once.
 *
 * A story that names its own time range gets a longer one when an item needs
 * it: the clock could never reach a walk that lies outside, nor show it.
 */
export function withImported(story: Story | null, items: readonly Item[]): Story | null {
  if (!story || items.length === 0) return story;

  const seen = new Set<string>();
  const merged: Item[] = [];
  // Later wins, so walk backwards and reverse — cheaper than a lookup pass.
  for (const item of [...(story.items ?? []), ...items].reverse()) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  merged.reverse();

  const map = { ...story, items: merged };
  // What has no date does not move the clock.
  const dated = items.filter((item) => item.type === 'track' || item.time);
  if (!story.timeline || !dated.length) return map;
  const { start, stop } = timelineBounds(story);
  // `createdAt` is what is left when no date can be read.
  const added = timelineBounds({ ...story, timeline: undefined, createdAt: start, media: [], scenes: [], items: dated });
  const earlier = Date.parse(added.start) < Date.parse(start);
  const later = Date.parse(added.stop) > Date.parse(stop);
  if (!earlier && !later) return map;
  return { ...map, timeline: { ...story.timeline, start: earlier ? added.start : start, stop: later ? added.stop : stop } };
}

/** Human summary for the panel and for a toast: "42 places from 2 files". */
export function summarise(files: readonly ImportedFile[]): string {
  const ok = files.filter((f) => !f.error);
  const failed = files.length - ok.length;
  const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  let scenes = 0;
  let features = 0;
  for (const { story, items } of ok) {
    if (story?.scenes.length) scenes += story.scenes.length;
    else features += items.length;
  }
  const found = [scenes && count(scenes, 'scene'), features && count(features, 'feature')].filter(Boolean).join(' and ');

  const parts: string[] = [];
  if (found) parts.push(`${found} from ${count(ok.length, 'file')}`);
  else if (ok.length) parts.push(`${count(ok.length, 'file')} with nothing locatable in ${ok.length === 1 ? 'it' : 'them'}`);
  if (failed) parts.push(`${failed} failed`);
  return parts.join(' · ') || 'Nothing imported';
}
