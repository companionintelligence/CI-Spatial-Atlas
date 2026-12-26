import { storyEntities, type Item, type Story } from '@companion-atlas/story';
import { isDrawingId, isUniqueId } from '../authoring/store.js';
import { safeIdPrefix } from './importFile.js';

/** What a thing from an opened file goes by, whatever else is open. */
export interface FileName {
  /** Ends in the key of its file, so nothing else has it. */
  exact: string;
  /** Where it is from, which a newer version of the file has as well: the id of a story, or the name of a map file. */
  file: string;
  /** The same with what it is called there. In a map file, that is often only a number. */
  loose: string;
  /** Of something in a story, its id there. */
  inStory?: string;
}

/**
 * The names of everything that opened files brought.
 *
 * An id on the map is not enough to find a thing again. Of two stories that both have a `scene-1`, the
 * later one has another id only as long as the first one is open (`ownIds.ts`). And the places of a map
 * file have new ids as soon as somebody changes the file. The scrapbook (`scrapbook/book.ts`) and the scenes
 * that somebody makes (`scenes/pictures.ts`) keep these names, and `memory/export.ts` finds the events of a Memory
 * by them.
 */
export interface FileNames {
  /** By the id on the map. What the map has without the files has none here. */
  of: ReadonlyMap<string, FileName>;
  /** The ids on the map, by either name, or by the id that the thing had in version 0.3.4 and earlier. */
  ids: ReadonlyMap<string, string>;
  /** The ids on the map, by those that places and photos had in version 0.3.4 and earlier. */
  then: ReadonlyMap<string, string>;
  /** The stories among the files, by the ids that they have themselves. */
  stories: readonly string[];
  /** The ids of the Memory or the linked story below the files, also of events that something from a file stands for now. */
  under: ReadonlySet<string>;
}

/**
 * What one file brings. The items of a story include its media. It has `read`, as it is in the file, beside `story`,
 * with its ids on the map.
 */
export interface NamedPart {
  fileName: string;
  key: string;
  items: readonly Item[];
  read?: Story;
  story?: Story;
}

/** Scenes first: where a scene and a place share an id, the lists show the scene. */
const listed = ({ scenes, items = [], media = [] }: Story): string[] => [...scenes, ...items, ...media].map(({ id }) => id);

/** The name of a file, also of a newer version of it: a browser calls the next download "trip (1).kml". */
export const nameOfFile = (fileName: string): string => fileName.normalize().replace(/ ?\(\d+\)(?=\.[^.]+$)/, '');

/**
 * @param own The ids that the map has without the files.
 * @param same The ids on the map of places that an older version of their file has as well, by those they have here.
 */
export function fileNames(
  parts: readonly NamedPart[], own: ReadonlySet<string> = new Set(), same: ReadonlyMap<string, string> = new Map(),
): FileNames {
  const of = new Map<string, FileName>();
  const ids = new Map<string, string>();
  const loose = new Map<string, string>();
  const then = new Map<string, string>();
  // The last one stays: of two versions of a file, that is the newer one.
  const add = (id: string, name: FileName) => {
    if (!own.has(id)) of.set(id, name);
    ids.set(name.exact, id);
    loose.set(name.loose, id);
  };

  for (const { fileName, key, items, read, story } of parts) {
    if (read && story) {
      const now = listed(story);
      const named = (id: string): FileName => ({ exact: `${id}-${key}`, file: read.id, loose: `${read.id}/${id}`, inStory: id });
      // From the last to the first, so that of two things with one id the first keeps it.
      for (const [id, onMap] of new Map(listed(read).map((id, i) => [id, now[i]!] as const).reverse())) {
        // A drawing of version 1.0 or later has an id that nothing else has. The original on this device has the same.
        add(onMap, { ...named(id), ...(isUniqueId(onMap) && { exact: onMap }) });
      }
      // Over somebody's Memory, the scenes of a file are pins.
      read.scenes.forEach(({ id }, i) => add(`stop-${story.scenes[i]!.id}`, named(`stop-${id}`)));
      storyEntities(read).forEach(({ id }, i) => then.set(id, items[i]!.id));
    } else {
      const file = nameOfFile(fileName);
      const prefix = `${safeIdPrefix(fileName)}_`;
      for (const item of items) {
        // An uploaded photo has an id of its own, without the key.
        const id = item.id.endsWith(`-${key}`) ? item.id.slice(0, -key.length - 1) : item.id;
        const onMap = same.get(item.id) ?? item.id;
        add(onMap, { exact: item.id, file, loose: `${file}/${id.startsWith(prefix) ? id.slice(prefix.length) : id}` });
        // Two files could use one id. The place of the last one was on the map.
        then.set(id, onMap);
      }
    }
  }

  const used = new Set([...own, ...parts.flatMap(({ items, story }) => [...items, ...story?.scenes ?? []].map(({ id }) => id))]);
  for (const [name, id] of [...then, ...loose]) {
    // An export has the ids that things have today. They stand for the originals, also for a drawing, which is in no file.
    if (!ids.has(name) && !used.has(name) && !isDrawingId(name)) ids.set(name, id);
  }
  return { of, ids, then, stories: parts.flatMap(({ read }) => read?.id ?? []), under: own };
}
