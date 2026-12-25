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
import { withoutEventsOf } from '../memory/export.js';
import type { Earlier } from '../scrapbook/useScrapbook.js';
import { localStoryBase, OWN_MAP } from '../story/localStory.js';
import { dropFile, keepFile, keptFiles } from '../story/myMap.js';
import { earlierIds, fileKey, importText, safeIdPrefix, type ImportedFile } from './importFile.js';
import { changedIds, idsOf, withOwnIds } from './ownIds.js';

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

  // Kept only now that Atlas has drawn it: a file that stops Atlas must not come back at every start.
  useEffect(() => {
    for (const file of unkept.current.splice(0)) {
      void keepFile({ fileName: file.fileName, text: textOf(file) }).then((stored) => {
        if (!stored) setFiles((prev) => prev.map((f) => f.key === file.key ? { ...f, notKept: true } : f));
      });
    }
  }, [files]);

  const removeFile = useCallback((file: ImportedFile) => {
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

/** What one file brings to a map. The items of a story include its media. */
interface Part {
  items: Item[];
  story?: Story;
  /** The story as it is in the file, with its own ids. */
  read?: Story;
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

  const taken = base && !usingLocalStory ? idsOf([...base.items ?? [], ...base.media ?? []], base.scenes) : idsOf();
  const parts = read.map(({ story, items, key = '' }): Part => {
    if (!story) return { items };
    const own = withOwnIds(story, taken, key);
    const things = own === story ? items : storyEntities(own);
    return { read: story, story: own, items: usingLocalStory ? things : [...things, ...stopsOf(own, things)] };
  });
  const items = parts.flatMap((part) => part.items);
  const earlier: Earlier = {
    ids: earlierIds(read, taken),
    // A copy of somebody's own map has the id of every such map.
    drafts: parts.flatMap(({ read: was, story }) => was && story && was.id !== OWN_MAP ? [{ scope: was.id, ids: changedIds(was, story) }] : []),
  };
  return {
    baseStory: base && (usingLocalStory ? ownMap(base, parts) : withImported(withoutEventsOf(items, base, earlier.ids), items)),
    /** What the files brought, with the ids that `baseStory` has. */
    importedItems: items,
    /** What an earlier version kept for these files in another way. */
    earlier,
    /** How many of the files are stories. */
    stories: parts.filter((part) => part.story).length,
    hasLocalFiles,
    unsavedFiles: local.some((file) => !file.saved),
    usingLocalStory,
  };
}

/** One story file is the map. With other files it still gives its name and its scenes, and several give their scenes. */
function ownMap(base: Story, parts: Part[]): Story {
  const stories = parts.flatMap(({ story }) => story ?? []);
  const [first] = stories;
  if (first && parts.length === 1) return first;
  // The clock has to reach the other files too.
  const map = first && stories.length === 1 ? { ...first, id: OWN_MAP, timeline: undefined } : localStoryBase(base);
  const once = <T extends { id: string }>(things: T[]) => [...new Map(things.map((thing) => [thing.id, thing])).values()];
  return withImported({
    ...map,
    items: [],
    media: once(stories.flatMap(({ media }) => media ?? [])),
    scenes: once(stories.flatMap(({ scenes }) => scenes)),
    // Its media are in the story, and would be drawn twice if they were items as well.
  }, parts.flatMap(({ story, items }) => story ? story.items ?? [] : items))!;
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
