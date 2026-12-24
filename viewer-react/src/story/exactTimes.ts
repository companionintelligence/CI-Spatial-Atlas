import { dateIn, instantMs, wallTime, type GeoPoint, type Item, type Scene, type Story } from '@companion-atlas/story';
import { placeInView } from '../authoring/camera.js';
import { inCalendar, photoZone, typedInstant } from '../model/civilTime.js';

/*
 * A time without a time zone is what the clocks said at the place. Files and assistants write many of them.
 * Here each becomes the instant that it was, once and where a story comes in, so that the list, the time bar
 * and the globe cannot read it in three ways, nor in the zone of whoever opens it. Without a place it is UTC.
 * A date without an hour stays a date.
 */

type Read = (text: string, at?: GeoPoint) => string;

/** Clocks go forward and back on a quarter of an hour, so one look-up serves all of a track that falls in it. */
const QUARTER = 15 * 60_000;

function reader(): Read {
  const offsets = new Map<string, number>();
  return (text, at) => {
    const written = dateIn(text) ?? text;
    const wall = wallTime(written);
    if (wall === undefined) return written;
    const zone = photoZone(at?.lat, at?.lon);
    if (!zone) return new Date(wall).toISOString();
    const quarter = Math.floor(wall / QUARTER) * QUARTER;
    const key = zone + quarter;
    const offset = offsets.get(key) ?? quarter - typedInstant(quarter, zone);
    offsets.set(key, offset);
    return new Date(inCalendar(wall - offset)).toISOString();
  };
}

function exactSpec<T extends Item['time'] | Scene['time']>(time: T, at: GeoPoint | undefined, read: Read): T {
  if (typeof time === 'string') return read(time, at) as T;
  return time && Object.fromEntries(Object.entries(time).map(([key, text]) => [key, text && read(text, at)])) as T;
}

/** Where the time of an item is read. The points of a track have places of their own. */
const placeOf = (item: Item): GeoPoint | undefined =>
  'position' in item ? item.position : 'positions' in item ? item.positions[0] : item.type === 'track' ? item.path[0] : undefined;

function exactItem(item: Item, read: Read): Item {
  const timed = item.time ? { ...item, time: exactSpec(item.time, placeOf(item), read) } : item;
  if (timed.type !== 'track') return timed;
  return { ...timed, path: timed.path.map((sample) => {
    const time = read(sample.time, sample);
    return time === sample.time ? sample : { ...sample, time };
  }) };
}

/** For the things in a map file. */
export function exactItems(items: readonly Item[]): Item[] {
  const read = reader();
  return items.map((item) => exactItem(item, read));
}

/** The time of a scene is read at the place in its view, where its slide shows it. */
export function exactTimes(story: Story): Story {
  const read = reader();
  const { timeline } = story;
  /** The clock of a story has no place of its own, so this has the hour at each of the story's places, in order. */
  const readings = (text: string): string[] => {
    if (read(text) === text) return [text];
    const places = [
      ...(story.items ?? []).map(placeOf), ...(story.media ?? []).map(({ location }) => location),
      ...story.scenes.map(({ camera }) => placeInView(camera)),
    ];
    const zones = new Map(places.map((at) => [photoZone(at?.lat, at?.lon), at]));
    if (zones.size !== 1) zones.delete(undefined);
    const all = [...zones.values()].map((at) => read(text, at));
    return all.length ? all.sort((a, b) => instantMs(a) - instantMs(b)) : [read(text)];
  };
  const first = (text: string | undefined) => text && readings(text)[0];
  const last = (text: string | undefined) => text && readings(text).at(-1);

  return {
    ...story,
    timeline: timeline && {
      ...timeline, start: first(timeline.start)!, stop: last(timeline.stop), end: last(timeline.end), current: first(timeline.current),
    },
    items: story.items?.map((item) => exactItem(item, read)),
    media: story.media?.map((media) => ({ ...media, capturedAt: media.capturedAt && read(media.capturedAt, media.location) })),
    scenes: story.scenes.map((scene) => ({ ...scene, time: exactSpec(scene.time, placeInView(scene.camera), read) })),
  };
}
