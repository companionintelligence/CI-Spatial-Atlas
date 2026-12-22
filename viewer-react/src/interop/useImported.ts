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
import { STORY_SCHEMA_ID, type Item, type Layer, type Story } from '@companion-atlas/story';
import { localStoryBase } from '../story/localStory.js';
import { dropFile, keepFile, keptFiles } from '../story/myMap.js';
import { fileKey, importText, safeIdPrefix, type ImportedFile } from './importFile.js';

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
  /** False until the files kept on this device are back. */
  ready: boolean;
}

/** What to keep of a file: its text or, for an uploaded photo, the story item it became. */
const textOf = ({ fileName, text, items }: ImportedFile): string =>
  text ?? JSON.stringify({ schema: STORY_SCHEMA_ID, id: safeIdPrefix(fileName), title: fileName, items, scenes: [] });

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
      const opened = stored.map(({ fileName, text }) => importText(fileName, text));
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

  const items = useMemo(() => files.flatMap((f) => f.items), [files]);
  const layers = useMemo(() => files.flatMap((f) => f.layers ?? []), [files]);

  const ready = !kept || restored;

  return useMemo(() => ({ items, layers, files, add, removeFile, ready }),
    [items, layers, files, add, removeFile, ready]);
}

/** Only the bundled sample can give way to a complete local document, or to
 * someone's own map (`mine`), which can be empty.
 * Other sources and mixed batches keep the regular feature-overlay behaviour. */
export function resolveImportedStory(
  base: Story | null,
  sample: boolean,
  imported: Pick<ImportedState, 'files' | 'items' | 'layers'>,
  mine = false,
) {
  const file = sample && imported.files.length === 1 ? imported.files[0] : undefined;
  const document = file?.format === 'story' && !file.error ? file.story : undefined;
  const hasLocalFiles = !!(imported.items.length || imported.layers.length || document?.scenes.length || document?.media?.length);
  const usingLocalStory = sample && (hasLocalFiles || mine);
  const standaloneStory = base && usingLocalStory && document ? document : null;
  // The projection in imported.items already includes story.media. Merging it
  // back into its own document would draw a second entity for each photo.
  const baseStory = standaloneStory ?? withImported(
    base && usingLocalStory ? localStoryBase(base) : base, imported.items,
  );
  return { baseStory, standaloneStory, hasLocalFiles, usingLocalStory };
}

/**
 * Merge imported items into a story for rendering.
 *
 * Returns the original object when there is nothing to merge, so the common
 * case doesn't hand the renderer a new object identity every render — the
 * Cesium viewer rebuilds its CZML data source when the story reference
 * changes, and doing that on every frame would be visible.
 *
 * Ids are made unique per file on the way in (`fileKey` in `importFile.ts`),
 * except in an Atlas story, which keeps its own. So a collision here means two
 * versions of one story, and this drops the earlier rather than rendering two
 * entities that fight over the same id.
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

  return { ...story, items: merged };
}

/** Human summary for the panel and for a toast: "42 places from 2 files". */
export function summarise(files: readonly ImportedFile[]): string {
  const ok = files.filter((f) => !f.error);
  const count = ok.reduce((n, f) => n + f.items.length, 0);
  const failed = files.length - ok.length;

  const parts: string[] = [];
  const scenes = files.length === 1 && ok[0]?.story?.scenes.length;
  if (scenes) parts.push(`${scenes} ${scenes === 1 ? 'scene' : 'scenes'} from 1 file`);
  else if (count) parts.push(`${count} ${count === 1 ? 'feature' : 'features'} from ${ok.length} ${ok.length === 1 ? 'file' : 'files'}`);
  else if (ok.length) parts.push(`${ok.length} ${ok.length === 1 ? 'file' : 'files'} with nothing locatable in ${ok.length === 1 ? 'it' : 'them'}`);
  if (failed) parts.push(`${failed} failed`);
  return parts.join(' · ') || 'Nothing imported';
}
