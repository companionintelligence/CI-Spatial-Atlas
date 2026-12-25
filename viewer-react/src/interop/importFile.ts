/**
 * Turn a dropped or picked file into canonical `Item`s.
 *
 * Everything lands in the `@companion-atlas/story` model rather than straight
 * into Cesium entities. That is the whole point: an imported placemark has to
 * be exportable back to KML, renderable on the WebXR globe, and collectable
 * into a scrapbook, and none of that happens for content that only exists as a
 * Cesium primitive. `storyToCzml` then draws it through the same path as
 * everything else.
 *
 * The React layer never calls the importers directly — it calls `importFiles`
 * and renders whatever comes back, including the failures, which are values
 * here rather than exceptions. A half-failed multi-file drop must still show
 * the files that worked.
 */
import {
  decodeText,
  geoJsonToItems,
  gpxToItems,
  kmlToItems,
  loadStory,
  normalizeCamera,
  pointAt,
  storyEntities,
  STORY_SCHEMA_ID,
  type Item,
  type Layer,
  type Story,
} from '@companion-atlas/story';
import { exactItems, exactTimes } from '../story/exactTimes.js';
import { detectFormat, type InteropFormat } from './detectFormat.js';
import { kmlFromKmz } from './kmz.js';
import type { TakenIds } from './ownIds.js';

export interface ImportedFile {
  fileName: string;
  /** Tells it from another file with the same name. See `fileKey`. */
  key?: string;
  format: InteropFormat;
  items: Item[];
  /** The validated document of an Atlas story file. A map of its own keeps its title and scenes (`ownMap`). */
  story?: Story;
  /**
   * Data sources the file carried, for the layer stack.
   *
   * Only an Atlas story document has any, and it is the document *this app
   * exports*: without this the export/import round trip was lossy in one
   * direction only. A user with four layers downloaded a story that correctly
   * held all four, dropped it back on the globe, and got the entities alone —
   * the layers, and the attributions a licence obliges them to carry, were
   * discarded at parse time with nothing said. A file that came from here has to
   * come back whole.
   */
  layers?: Layer[];
  /** Present when nothing could be read. `items` is empty when it is set. */
  error?: string;
  /** The file as text, for keeping it on this device. `useImported` takes it from here. */
  text?: string;
  /** It belongs to a map kept on this device, and this device could not keep it. */
  notKept?: boolean;
  /** What it brought is in their Companion Memory. */
  saved?: boolean;
}

export interface ImportResult {
  files: ImportedFile[];
  items: Item[];
  /** Every layer across the batch, in file order. Feed these to the layer
   *  stack's `mergeStoryLayers`; nothing else reads a dropped story's layers. */
  layers: Layer[];
  /** True when at least one file yielded no items and no error — a valid
   *  document that simply had nothing locatable in it. Worth saying out loud;
   *  otherwise the UI looks broken. */
  hadEmpty: boolean;
}

/** How much of a file to look at before deciding what it is. Big enough to
 *  clear a KML `<Document>` preamble or a GeoJSON `crs` block. */
const SNIFF_BYTES = 4096;

/**
 * Parse one already-read file. Separated from the File/FileReader plumbing so
 * the format→importer decision is testable without a DOM.
 */
export function importText(fileName: string, text: string): ImportedFile {
  const file = parse(fileName, text);
  const key = fileKey(fileName, text);
  // A story keeps its own ids, because its scenes go by them.
  if (file.story) return { ...file, key };
  return { ...file, key, items: exactItems(file.items).map((item) => ({ ...item, id: `${item.id}-${key}` })) };
}

const NO_MAP = "Not a KML, KMZ, GPX, GeoJSON or Atlas story file. Check the file's contents, not just its name.";
const NEWER_STORY = 'This story is from a newer version of Atlas. Update Atlas, or reload this page, and open it again.';

const isGeoJson = (doc: unknown): boolean =>
  /^(?:Feature(?:Collection)?|(?:Multi)?(?:Point|LineString|Polygon)|GeometryCollection)$/.test(
    String((doc as { type?: unknown } | null)?.type));

/** Names the first place that is not on Earth. People and programs swap latitude and longitude, and then a memory is somewhere else. */
function offTheGlobe(story: Story): string | undefined {
  const places = [
    ...storyEntities(story).flatMap((item) => {
      const points = 'position' in item ? [item.position] : 'positions' in item ? item.positions : 'path' in item ? item.path : [];
      return points.map((at) => ({ name: item.title ?? item.id, at }));
    }),
    ...story.scenes.map((scene) => ({ name: scene.title ?? scene.id, at: normalizeCamera(scene.camera)?.location })),
  ];
  const lost = places.find(({ at }) => at && !pointAt(at.lat, at.lon));
  return lost?.at && `“${lost.name}” is not on the globe: latitude ${lost.at.lat}, longitude ${lost.at.lon}. ` +
    'Latitude goes from -90 to 90 and longitude from -180 to 180.';
}

function parse(fileName: string, text: string): ImportedFile {
  const format = detectFormat(fileName, text.slice(0, SNIFF_BYTES));
  const idPrefix = safeIdPrefix(fileName);

  try {
    switch (format) {
      case 'kml':
        return { fileName, format, items: kmlToItems(text, { idPrefix }) };

      case 'gpx':
        return { fileName, format, items: gpxToItems(text, { idPrefix }) };

      case 'geojson':
      case 'story': {
        // Media can push the root schema beyond the sniff window. Check the
        // parsed document before routing a .json file to the GeoJSON importer.
        const parsed = JSON.parse(text);
        const schema = String(parsed?.schema ?? '');
        if (!schema.startsWith('companion.atlas/story@')) {
          if (!isGeoJson(parsed)) return { fileName, format: 'unknown', items: [], error: NO_MAP };
          return { fileName, format: 'geojson', items: geoJsonToItems(parsed, { idPrefix }) };
        }
        if (schema !== STORY_SCHEMA_ID) return { fileName, format: 'story', items: [], error: NEWER_STORY };
        const story = exactTimes(loadStory(parsed));
        const lost = offTheGlobe(story);
        if (lost) return { fileName, format: 'story', items: [], error: lost };
        return { fileName, format: 'story', story, items: storyEntities(story), layers: story.layers ?? [] };
      }

      default:
        return { fileName, format, items: [], error: NO_MAP };
    }
  } catch (err) {
    return { fileName, format, items: [], error: describe(err) };
  }
}

/** Read and import a batch. Never rejects: per-file failures are reported in
 *  the result so one bad file in a multi-file drop does not lose the rest. */
export async function importFiles(files: readonly File[]): Promise<ImportResult> {
  const results = await Promise.all(
    files.map(async (file): Promise<ImportedFile> => {
      try {
        // A ZIP has to be caught by its bytes. Text would spoil the first of them,
        // and an archive with its pictures is long.
        const bytes = new Uint8Array(await file.arrayBuffer());
        const isKmz = detectFormat(file.name, decodeText(bytes.subarray(0, SNIFF_BYTES)), bytes) === 'kmz';
        const text = isKmz ? await kmlFromKmz(bytes) : decodeText(bytes);
        return { ...importText(file.name, text), text };
      } catch (err) {
        return { fileName: file.name, format: 'unknown', items: [], error: describe(err) };
      }
    }),
  );

  return {
    files: results,
    items: results.flatMap((r) => r.items),
    layers: results.flatMap((r) => r.layers ?? []),
    // A story can have layers or a camera tour without any projected items.
    hadEmpty: results.some((r) => !r.error && r.items.length === 0 && !r.layers?.length && !r.story?.scenes.length),
  };
}

/**
 * The part of an item's id that a person can recognize: the file's name.
 *
 * Kept NCName-safe (letters, digits, `-`, `_`, `.`, not leading with a digit)
 * because these ids go back out through `storyToKml`, where `xsd:ID` rejects
 * anything else. That drops much of some names: a date and `京都` both leave
 * `import`. `fileKey` is what keeps the ids of two files apart.
 */
export function safeIdPrefix(fileName: string): string {
  const stem = fileName.replace(/\.[^.]+$/, '');
  const cleaned = stem.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[^A-Za-z_]+/, '');
  return cleaned.slice(0, 40) || 'import';
}

/**
 * A short fingerprint of a file's name and text, which ends the id of every item
 * in it. So two files do not hide each other's items, even when they share a name
 * or both use `<Placemark id="1">`. A file opened again has the ids it had, and
 * the scenes and scrapbooks that use its items still find them.
 */
export function fileKey(fileName: string, text: string): string {
  let hash = 0x811c9dc5;
  // Part by part: joining them would hold the text of a large file twice.
  for (const part of [fileName, text]) {
    for (let i = 0; i < part.length; i += 1) hash = Math.imul(hash ^ part.charCodeAt(i), 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * The ids that the places of these files had until version 0.3.4, when no id ended in the key of its file,
 * and the ones that they have now. Scrapbooks, scenes and Memories from then go by them. An id that is on
 * the map as it is (`taken`) stands for what has it there.
 */
export function earlierIds(files: readonly ImportedFile[], taken: TakenIds): ReadonlyMap<string, string> {
  const ids = new Map<string, string>();
  for (const { key, items } of files) {
    for (const { id } of key ? items : []) {
      const before = id.slice(0, -`-${key}`.length);
      if (id === `${before}-${key}` && !ids.has(before) && !taken.items.has(before) && !taken.scenes.has(before)) ids.set(before, id);
    }
  }
  return ids;
}

function describe(err: unknown): string {
  if (err instanceof SyntaxError) return `Not valid JSON: ${err.message}`;
  if (err instanceof Error) return err.message;
  return String(err);
}
