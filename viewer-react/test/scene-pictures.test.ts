/** A scene that somebody made with something from an opened file (src/scenes/pictures.ts), when that file changes or another one is open too. */
import { withPictures, type Item, type Story } from '@companion-atlas/story';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { showable, useScenes } from '../src/scenes/index.js';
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

const open = (...files: File[]) => openOver(sample, null, ...files);
function openOver(base: Story, scope: string | null, ...files: File[]) {
  const { baseStory, names } = resolveImportedStory(base, base === sample, files, true);
  const pictures = showable(baseStory!, names);
  const deck = use(() => useScenes(scope, { map: pictures }));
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

it('shows one place in two scenes that somebody made with two versions of its file, whichever is open', async () => {
  const [older, newer] = [photos(photo('Bridge', -9.1)), photos(photo('Old bridge', -9.1))];
  let atlas = open(older);
  atlas.current().create({ title: 'One', itemIds: [atlas.idOf('Bridge')] });
  await vi.waitFor(() => expect(kept().shows).toHaveLength(1));
  atlas.unmount();
  atlas = open(older, newer);
  atlas.current().create({ title: 'Two', itemIds: [atlas.idOf('Old bridge')] });
  await vi.waitFor(() => expect(kept().shows).toHaveLength(2));
  atlas.unmount();
  for (const [file, title] of [[newer, 'Old bridge'], [older, 'Bridge'], [newer, 'Old bridge']] as const) {
    atlas = open(file);
    await vi.waitFor(() => expect([0, 1].map(atlas.shows)).toEqual([[`${title}, 38`], [`${title}, 38`]]));
    atlas.current().update(atlas.current().scenes[0]!.id, { narrative: `Beside ${title}.` });
    await vi.waitFor(() => expect(kept().scenes[0].narrative).toBe(`Beside ${title}.`));
    atlas.unmount();
  }
});

const told = (id: string, lat: number) => importText(`${id}.json`, JSON.stringify({
  ...sample, id, title: id, items: [{ id: 'harbor', type: 'marker', title: 'Harbor', time: '2026-05-01T10:00:00Z', position: { lat, lon: -8 } } satisfies Item],
}));
const [porto, faro] = [told('porto', 41), told('faro', 37)];

it('shows what is in its own story, whichever other story has the same ids', async () => {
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

it('of version 0.3.4 keeps the ids that it has, whatever is open when somebody changes the deck', async () => {
  const deck = JSON.stringify({ v: 1, adoptedFrom: null, scenes: [
    { id: 'boats', title: 'Boats', itemIds: ['harbor'] }, { id: 'tram', title: 'By the river', itemIds: ['photos_0'] }, { id: 'end', title: 'The end' },
  ] });
  stored.set('atlas.scenes.v1', deck);
  const first = photos(photo('Tram', -9.1), photo('Castle', -9.2));
  const newer = photos(photo('Beach', -9.4), photo('Tram', -9.1), photo('Castle', -9.2));
  for (const [i, [files, ...shows]] of ([
    [[faro], 'Harbor, 37', '?'], [[porto], 'Harbor, 41', '?'], [[porto, first], 'Harbor, 41', 'Tram, 38'], [[newer], '?', 'Tram, 38'],
    [[photos(photo('Beach', -9.4))], '?', '?'], [[first], '?', 'Tram, 38'], [[porto], 'Harbor, 41', '?'],
  ] as [File[], string, string][]).entries()) {
    const atlas = open(...files);
    await vi.waitFor(() => expect([atlas.shows(0), atlas.shows(1)]).toEqual(shows.map((one) => [one])));
    atlas.current().update('end', { title: `The end ${i}` });
    await vi.waitFor(() => expect(kept().scenes[2].title).toBe(`The end ${i}`));
    expect(kept().scenes.slice(0, 2)).toEqual(JSON.parse(deck).scenes.slice(0, 2));
    atlas.unmount();
  }

  // So does one that somebody deletes and puts back, beside a story that calls something else the same.
  const exported = importText('exported.json', JSON.stringify({ ...sample, id: 'exported', items: [{ ...porto.items[0]!, id: 'photos_0' }] }));
  let atlas = open(first, exported);
  await vi.waitFor(() => expect(atlas.current().count).toBe(3));
  atlas.current().remove('tram');
  await vi.waitFor(() => expect(atlas.current().count).toBe(2));
  atlas.current().putBack();
  await vi.waitFor(() => expect(atlas.shows(1)).toEqual(['Tram, 38']));
  expect(kept().scenes[1]).toEqual(JSON.parse(deck).scenes[1]);
  atlas.unmount();
  atlas = open(newer);
  await vi.waitFor(() => expect(atlas.shows(1)).toEqual(['Tram, 38']));
  atlas.unmount();
  // And one whose picture is in a new scene as well.
  atlas = open(first);
  await vi.waitFor(() => expect(atlas.current().count).toBe(3));
  atlas.current().create({ title: 'Again', itemIds: [atlas.idOf('Tram')] });
  await vi.waitFor(() => expect(atlas.shows(3)).toEqual(['Tram, 38']));
  atlas.unmount();
  atlas = open(newer);
  await vi.waitFor(() => expect([atlas.shows(1), atlas.shows(3)]).toEqual([['Tram, 38'], ['Tram, 38']]));
  atlas.unmount();
  // What somebody chooses now is kept with its exact name.
  atlas = open(first);
  await vi.waitFor(() => expect(atlas.shows(1)).toEqual(['Tram, 38']));
  atlas.current().update('tram', { itemIds: [...atlas.current().scenes[1]!.itemIds!, atlas.idOf('Castle')] });
  await vi.waitFor(() => expect(atlas.shows(1)).toEqual(['Tram, 38', 'Castle, 38']));
  expect(kept().scenes[1].itemIds).toEqual(first.items.map(({ id }) => id));
  atlas.unmount();
});

it('shows what their Companion Memory has, whichever file is open over it', async () => {
  const first = photos(photo('Tram', -9.1), photo('Castle', -9.2));
  // "Import from Memory" brings photos with the ids that they had in version 0.3.4.
  const memory = (title: string): Story => ({ ...sample, id: 'companion-memory', items: first.items.map((item, i) => ({ ...item, id: `photos_${i}`, ...(!i && { title }) })) });
  const scenes = [{ id: 'tram', title: 'By the river', itemIds: ['photos_0'] }];
  stored.set('atlas.scenes.v1:memory', JSON.stringify({ v: 1, adoptedFrom: null, scenes }));
  for (const [i, [files, title]] of ([
    [[first], 'Tram'], [[photos(photo('Beach', -9.4))], 'Tram'], [[], 'Tram'], [[first], 'Tram 28'], [[], 'Tram 28'],
  ] as [File[], string][]).entries()) {
    const atlas = openOver(memory(title), 'memory', ...files);
    await vi.waitFor(() => expect(atlas.shows()).toEqual([`${title}, 38`]));
    atlas.current().update('tram', { narrative: `${i}` });
    await vi.waitFor(() => expect(JSON.parse(stored.get('atlas.scenes.v1:memory')!)).toEqual({ v: 1, adoptedFrom: null, scenes: [{ ...scenes[0], narrative: `${i}` }] }));
    atlas.unmount();
  }
});

it('has a picture that changes a little in each version of its file', async () => {
  let atlas = open(photos(photo('Tram', -9.1)));
  atlas.current().create({ title: 'By the river', itemIds: [atlas.idOf('Tram')] });
  await vi.waitFor(() => expect(kept().shows).toHaveLength(1));
  atlas.unmount();
  const beach = photo('Beach', -9.4);
  for (const [title, lon] of [['Tram 28', -9.1], ['Tram 28', -9.103], ['The tram', -9.103], ['The tram', -9.106]] as const) {
    atlas = open(photos(beach, photo(title, lon), beach));
    await vi.waitFor(() => expect(atlas.shows()).toEqual([`${title}, 38`]));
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
