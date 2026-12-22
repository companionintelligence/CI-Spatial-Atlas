/** GPX 1.0/1.1 waypoints, routes and track segments → canonical Story items. */
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { groundLine } from './ground.js';
import { plainText } from './plainText.js';
import { STORY_SCHEMA_ID, Story } from './schema.js';
import type { GeoPoint, Item, Story as StoryT, TrackSample } from './schema.js';

export interface GpxImportOptions {
  /** Prefix for generated, KML-export-safe item ids. Default `gpx`. */
  idPrefix?: string;
}

export interface GpxStoryOptions extends GpxImportOptions {
  id?: string;
  title?: string;
  description?: string;
}

type Node = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  trimValues: true,
  isArray: (name) => ['wpt', 'rte', 'rtept', 'trk', 'trkseg', 'trkpt'].includes(name),
});

const isNode = (value: unknown): value is Node =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

function asArray(value: unknown): unknown[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (isNode(value)) return text(value['#text']);
  return undefined;
}

/** Some apps write HTML into their descriptions. */
const words = (value: unknown): string | undefined => plainText(text(value) ?? '') || undefined;

function finite(value: unknown): number | undefined {
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '' || (typeof raw !== 'string' && typeof raw !== 'number')) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Reject non-ISO and impossible dates instead of letting Date normalise them. */
function timestamp(value: unknown): string | undefined {
  const raw = text(value);
  if (!raw) return undefined;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.exec(raw);
  if (!match) return undefined;
  const [, y, mo, d, h, mi, s] = match;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth || hour > 23 || minute > 59 || second > 59) return undefined;
  const instant = new Date(raw);
  return Number.isNaN(instant.valueOf()) ? undefined : instant.toISOString();
}

function point(value: unknown): { position: GeoPoint; time?: string } | undefined {
  if (!isNode(value)) return undefined;
  const lat = finite(value['@_lat']);
  const lon = finite(value['@_lon']);
  if (lat === undefined || lon === undefined || lat < -90 || lat > 90 || lon < -180 || lon > 180) return undefined;
  const height = finite(value.ele);
  return {
    position: height === undefined ? { lat, lon } : { lat, lon, height },
    time: timestamp(value.time),
  };
}

function read(input: string | Uint8Array | ArrayBuffer): Node {
  const xml = typeof input === 'string' ? input : new TextDecoder().decode(input);
  // GPX carries personal routes; do not expand custom XML entities from a file.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('GPX with a DTD or custom entities is not supported.');
  const valid = XMLValidator.validate(xml);
  if (valid !== true) throw new Error('Not valid GPX XML.');
  const parsed = parser.parse(xml) as Node;
  if (!isNode(parsed.gpx)) throw new Error('Not a GPX document: missing <gpx> root.');
  return parsed.gpx;
}

function itemsFromRoot(root: Node, opts: GpxImportOptions): Item[] {
  const prefix = (opts.idPrefix ?? 'gpx').replace(/[^A-Za-z0-9._-]/g, '_').replace(/^[^A-Za-z_]+/, '') || 'gpx';
  const items: Item[] = [];

  asArray(root.wpt).forEach((raw, i) => {
    const value = point(raw);
    if (!value || !isNode(raw)) return;
    const name = text(raw.name);
    items.push({
      id: `${prefix}_wpt_${i}`,
      type: 'marker',
      title: name,
      placeName: name,
      source: { kind: 'import' },
      description: words(raw.desc) ?? words(raw.cmt),
      position: value.position,
      time: value.time ? { at: value.time } : undefined,
    });
  });

  const addPath = (rawPoints: unknown[], id: string, title?: string, description?: string): void => {
    const points = rawPoints.map(point).filter((p): p is NonNullable<typeof p> => !!p);
    if (!points.length) return;
    // An incomplete time series still has useful geometry. Keep it as a line;
    // a sampled track must never invent times for its missing samples.
    if (points.every((p) => p.time)) {
      items.push({
        id,
        type: 'track',
        title,
        description,
        source: { kind: 'import' },
        path: points.map((p): TrackSample => ({
          lon: p.position.lon,
          lat: p.position.lat,
          height: p.position.height,
          time: p.time!,
        })),
      });
    } else if (points.length >= 2) {
      const positions = points.map((p) => p.position);
      items.push({ id, type: 'line', title, description, source: { kind: 'import' }, positions, ...groundLine(positions) });
    } else {
      items.push({ id, type: 'marker', title, description, source: { kind: 'import' }, position: points[0]!.position });
    }
  };

  asArray(root.rte).forEach((raw, i) => {
    if (!isNode(raw)) return;
    addPath(asArray(raw.rtept), `${prefix}_rte_${i}`, text(raw.name), words(raw.desc) ?? words(raw.cmt));
  });

  asArray(root.trk).forEach((raw, i) => {
    if (!isNode(raw)) return;
    const segments = asArray(raw.trkseg);
    segments.forEach((segment, j) => {
      if (!isNode(segment)) return;
      const name = text(raw.name);
      addPath(
        asArray(segment.trkpt),
        `${prefix}_trk_${i}_seg_${j}`,
        segments.length > 1 && name ? `${name} · segment ${j + 1}` : name,
        words(raw.desc) ?? words(raw.cmt),
      );
    });
  });

  return items;
}

export function gpxToItems(input: string | Uint8Array | ArrayBuffer, opts: GpxImportOptions = {}): Item[] {
  return itemsFromRoot(read(input), opts);
}

export function gpxToStory(input: string | Uint8Array | ArrayBuffer, opts: GpxStoryOptions = {}): StoryT {
  const root = read(input);
  const metadata = isNode(root.metadata) ? root.metadata : {};
  return Story.parse({
    schema: STORY_SCHEMA_ID,
    id: opts.id ?? 'gpx-import',
    title: opts.title ?? text(metadata.name) ?? 'Imported GPX',
    description: opts.description ?? words(metadata.desc),
    items: itemsFromRoot(root, opts),
    scenes: [],
  });
}
