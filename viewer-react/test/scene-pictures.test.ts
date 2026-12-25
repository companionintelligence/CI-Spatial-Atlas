/** A scene that somebody made with something from an opened file (src/scenes/pictures.ts), when that file changes or another one is open too. */
import type { Item, Story } from '@companion-atlas/story';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { showable, useScenes, withPictures } from '../src/scenes/index.js';
import { use } from './mount.js';

type File = ReturnType<typeof importText>;
const sample = { schema: 'companion.atlas/story@1', id: 'sample', title: 'Sample', scenes: [], items: [] } as Story;
const photo = (title: string, lon: number, more = {}) => ({
  type: 'Feature', properties: { name: title, image: `https://example.test/${title}.jpg`, time: '2026-04-03T10:00:00Z', ...more }, geometry: { type: 'Point', coordinates: [lon, 38] },
});
const photos = (...features: object[]) => importText('photos.geojson', JSON.stringify({ type: 'FeatureCollection', features }));

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } });
});
afterEach(() => vi.unstubAllGlobals());

function open(...files: File[]) {
  const { baseStory, names } = resolveImportedStory(sample, true, files, true);
  const pictures = showable(baseStory!, names);
  const deck = use(() => useScenes(null, { map: pictures }));
  /** What the scene shows, and '?' for what is not on the map. */
  const shows = (scene = 0) => deck.current().scenes[scene]!.itemIds?.map((id) => {
    const item = baseStory!.items!.find((one) => one.id === id);
    return item ? `${item.title}, ${'position' in item && item.position!.lat}` : '?';
  });
  return { ...deck, shows, idOf: (title: string, lat = 38) => baseStory!.items!.find((item) => item.title === title && (item as { position: { lat: number } }).position.lat === lat)!.id };
}
const kept = () => JSON.parse(stored.get('atlas.scenes.v1')!);

it('has its picture again in every newer version of the file, and none in place of it', async () => {
  let atlas = open(photos(photo('Tram', -9.1), photo('Castle', -9.2)));
  atlas.current().create({ title: 'By the river', itemIds: [atlas.idOf('Tram')] });
  await vi.waitFor(() => expect(atlas.shows()).toEqual(['Tram, 38']));
  atlas.unmount();

  // More photos at the top. Then somebody corrects its title, and its place after that.
  const beach = photo('Beach', -9.4);
  for (const [file, title] of [
    [photos(beach, photo('Tram', -9.1)), 'Tram'], [photos(beach, photo('Tram 28', -9.1)), 'Tram 28'], [photos(beach, photo('Tram 28', -9.103)), 'Tram 28'],
  ] as const) {
    atlas = open(file);
    await vi.waitFor(() => expect(atlas.shows()).toEqual([`${title}, 38`]));
    const { itemIds } = kept().scenes[0];
    atlas.current().update(atlas.current().scenes[0]!.id, { narrative: `Beside ${title}.` });
    await vi.waitFor(() => expect(kept()).toMatchObject({ scenes: [{ itemIds }], shows: [{ id: itemIds[0], from: { title } }] }));
    atlas.unmount();
  }
  // Without it, the one that has its number now does not come in its place.
  atlas = open(photos(beach, photo('Castle', -9.2)));
  await vi.waitFor(() => expect(atlas.shows()).toEqual(['?']));
  atlas.unmount();
});

it('shows what is in its own story, whichever other story has the same ids', async () => {
  const told = (id: string, lat: number) => importText(`${id}.json`, JSON.stringify({
    ...sample, id, title: id, items: [{ id: 'harbor', type: 'marker', title: 'Harbor', time: '2026-05-01T10:00:00Z', position: { lat, lon: -8 } } satisfies Item],
  }));
  const [porto, faro] = [told('porto', 41), told('faro', 37)];
  let atlas = open(porto, faro);
  atlas.current().create({ title: 'Boats', itemIds: [atlas.idOf('Harbor', 37)] });
  await vi.waitFor(() => expect(atlas.shows()).toEqual(['Harbor, 37']));
  atlas.unmount();
  for (const [files, shows] of [[[faro], 'Harbor, 37'], [[faro, porto], 'Harbor, 37'], [[porto], '?'], [[porto, faro], 'Harbor, 37']] as const) {
    atlas = open(...files);
    await vi.waitFor(() => expect(atlas.shows()).toEqual([shows]));
    atlas.unmount();
  }

  // Made while only one of them was open.
  stored.clear();
  atlas = open(faro);
  atlas.current().create({ title: 'Boats', itemIds: ['harbor'] });
  await vi.waitFor(() => expect(atlas.shows()).toEqual(['Harbor, 37']));
  atlas.unmount();
  for (const [file, shows] of [[porto, '?'], [faro, 'Harbor, 37']] as const) {
    atlas = open(file);
    await vi.waitFor(() => expect(atlas.shows()).toEqual([shows]));
    atlas.unmount();
  }
});

it('has a picture without a name or a date, also with an older version of its file beside it', async () => {
  const nameless = (lon: number) => photo('', lon, { name: undefined, time: undefined, image: `https://example.test/${-lon}.jpg` });
  const newer = photos(nameless(-9.4), nameless(-9.1));
  let atlas = open(newer);
  atlas.current().create({ title: 'By the river', itemIds: [newer.items[1]!.id] });
  await vi.waitFor(() => expect(atlas.current().count).toBe(1));
  atlas.unmount();
  const older = photos(nameless(-9.1));
  atlas = open(older, newer);
  await vi.waitFor(() => expect(atlas.current().scenes[0]!.itemIds).toEqual([older.items[0]!.id]));
  expect(atlas.shows()).toHaveLength(1);
  expect(atlas.shows()).not.toEqual(['?']);
  atlas.unmount();
});

it('takes its picture along into a file of its own', () => {
  const file = photos(photo('Tram', -9.1), photo('Castle', -9.2));
  const { baseStory } = resolveImportedStory(sample, true, [file], true);
  const [tram] = baseStory!.items!;
  const journey: Story = { ...sample, id: 'journey', scenes: [{ id: 'river', title: 'By the river', itemIds: [tram!.id] }] };
  const whole = withPictures(journey, baseStory);
  expect(whole).toEqual({ ...journey, items: [tram], media: [] });
  expect(withPictures(whole, baseStory)).toBe(whole);
  const photoOf: Story = { ...sample, media: [{ id: 'pier', kind: 'image', uri: 'https://example.test/pier.jpg' }] };
  expect(withPictures({ ...journey, scenes: [{ id: 'river', mediaIds: ['pier', 'gone'] }] }, photoOf).media).toEqual(photoOf.media);
});

it('has it as well after it was deleted and put back', async () => {
  let atlas = open(photos(photo('Tram', -9.1)));
  const { id } = atlas.current().create({ title: 'By the river', itemIds: [atlas.idOf('Tram')] });
  await vi.waitFor(() => expect(atlas.current().count).toBe(1));
  atlas.current().remove(id);
  await vi.waitFor(() => expect(atlas.current().count).toBe(0));
  expect(kept().shows).toBeUndefined();
  atlas.current().putBack();
  await vi.waitFor(() => expect(kept().shows).toHaveLength(1));
  atlas.unmount();
  atlas = open(photos(photo('Beach', -9.4), photo('Tram', -9.1)));
  await vi.waitFor(() => expect(atlas.shows()).toEqual(['Tram, 38']));
  atlas.unmount();
});
