/** What people made with version 0.3.4 and earlier, when the ids of places from a file did not end in the key of that file. */
import { memoryToStory, storyEntities, storyToKml, type Item, type Scene, type Story } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { exportStoryToMemory, planExport } from '../src/memory/export.js';
import { importFromMemory } from '../src/memory/import.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { showable, useScenes } from '../src/scenes/index.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { startFakeMemory } from './memory-server.js';
import { use } from './mount.js';

const place = (name: string, lon: number, id = '') => `<Placemark${id}><name>${name}</name>
  <TimeStamp><when>2026-04-03T17:00:00Z</when></TimeStamp><Point><coordinates>${lon},38</coordinates></Point></Placemark>`;
const kml = (...places: string[]) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${places.join('')}</Document></kml>`;
const trip = importText('trip.kml', kml(place('Lisbon', -9), place('Sintra', -9.4), place('Cascais', -9.42, ' id="cascais"')));
const other = importText('trip.kml', kml(place('Porto', -8.6)));
const [lisbon, sintra, cascais] = trip.items.map((item) => item.id);
/** The places of that file as they were then. */
const before = trip.items.map((item, i) => ({ ...item, id: ['trip_0', 'trip_1', 'cascais'][i]! }));
const told = (id: string, items: Item[] = [], scenes = [`${id}-1`, `${id}-2`]) => importText(`${id}.json`, JSON.stringify({
  schema: 'companion.atlas/story@1', id, title: id, scenes: scenes.map((scene) => ({ id: scene, title: `${id} ${scene}` })), items,
}));
const sample = { schema: 'companion.atlas/story@1', id: 'sample', title: 'Sample', scenes: [], items: [] } as Story;
const map = (...files: ReturnType<typeof importText>[]) => resolveImportedStory(sample, true, files, true);

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('the ids from then', () => {
  const now = (...files: ReturnType<typeof importText>[]) => ['trip_0', 'trip_1', 'cascais'].map((id) => map(...files).names.ids.get(id));

  it('lead to the same places', () => {
    expect(now(trip)).toEqual([lisbon, sintra, cascais]);
    expect(now(told('porto'))).toEqual([undefined, undefined, undefined]);
  });

  it('stay with what has them today', () => {
    const exported = told('porto', [{ id: 'trip_1', type: 'marker', position: { lat: 38, lon: -9.4 } }]);
    expect(now(trip, exported)).toEqual([lisbon, undefined, cascais]);
  });

  it('lead to the last of two files, which was on the map, or to the first where both have the same place', () => {
    const longer = importText('trip.kml', kml(place('Lisbon', -9), place('Sintra', -9.4), place('Evora', -7.9)));
    expect(now(trip, other)).toEqual([other.items[0]!.id, sintra, cascais]);
    expect(now(trip, longer)).toEqual([lisbon, sintra, cascais]);
    for (const another of [place('Lisbon', -8), place('Alfama', -9)]) {
      const file = importText('trip.kml', kml(another));
      expect(now(trip, file)).toEqual([file.items[0]!.id, sintra, cascais]);
    }
  });

  it('are not those of a drawing, whose copy is in a file, but those of a file that is called like one', () => {
    const drawing: Item = { id: 'draw-marker-3f9a2c01', type: 'marker', title: 'Our tree', position: { lat: 38, lon: -9 } };
    const copy = importText('My map.kml', storyToKml({ ...sample, items: [drawing] }));
    expect(map(copy).names.ids.has(drawing.id)).toBe(false);
    const way = importText('draw-route.kml', kml(place('River', -9)));
    expect(map(way).names.ids.get('draw-route_0')).toBe(way.items[0]!.id);
  });
});

describe('a scrapbook from then', () => {
  const OLD = 'atlas.scrapbook.v1:local-imports';
  const kept = () => JSON.parse(stored.get('atlas.scrapbook.v2:local-imports') ?? 'null');
  /** As that version wrote it, also with nothing in it once such a map was on the screen. */
  const keep = (scope: string, memoryIds: string[], more = {}) => stored.set(`atlas.scrapbook.v1:${scope}`,
    JSON.stringify({ title: '', visibility: 'private', memoryIds, curated: false, ...more }));
  const open = (...files: ReturnType<typeof importText>[]) => {
    const { baseStory, names } = map(...files);
    const { memories, covered } = deriveModel(baseStory!);
    const onMap = { memories, covered, names, drafts: names.stories };
    return use(() => useScrapbook('local-imports', onMap));
  };

  it('has its places, words and ways again, keeps them with what they mean, and stays as it was', async () => {
    keep('local-imports', ['trip_0', 'hike_0', 'cascais'], {
      title: 'Spring', captions: [{ id: 'trip_0', text: 'So much light.' }], travel: [{ fromId: 'trip_0', toId: 'cascais', mode: 'bike' }],
    });
    const old = stored.get(OLD);
    let book = open(trip);
    const spring = {
      title: 'Spring', memoryIds: [lisbon, cascais],
      captions: [{ id: lisbon, text: 'So much light.' }], travel: [{ fromId: lisbon, toId: cascais, mode: 'bike' }],
    };
    expect(book.current().draft).toMatchObject(spring);
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Spring', entries: [{ id: lisbon }, { id: cascais }] }));
    book.unmount();
    // Their old numbers mean other places since.
    for (const name of ['Lisbon', 'Lisboa']) {
      const newer = importText('trip.kml', kml(place('Evora', -7.9), place(name, -9)));
      book = open(newer);
      expect(book.current().draft).toMatchObject({ memoryIds: [newer.items[1]!.id], captions: [{ text: 'So much light.' }] });
      book.unmount();
    }
    book = open(trip);
    book.current().remove(cascais!);
    await vi.waitFor(() => expect(kept()).toMatchObject({ entries: [{ id: lisbon }], travel: [] }));
    book.current().undo!.run();
    await vi.waitFor(() => expect(book.current().draft).toMatchObject(spring));
    await vi.waitFor(() => expect(kept().entries).toHaveLength(2));
    book.current().remove(cascais!);
    await vi.waitFor(() => expect(kept().entries).toHaveLength(1));
    book.unmount();

    // Its other file is on the map later.
    const hike = importText('hike.kml', kml(place('Ericeira', -9.41)));
    book = open(trip, hike);
    expect(book.current().draft.memoryIds).toEqual([lisbon, hike.items[0]!.id]);
    expect(stored.get(OLD)).toBe(old);
    book.unmount();
  });

  it('has a way once both of its places are on the map, and is no longer as the Companion wrote it', async () => {
    keep('local-imports', ['trip_0', 'hike_0'], { curated: true, travel: [{ fromId: 'trip_0', toId: 'hike_0', mode: 'bike' }] });
    let book = open(trip);
    expect(book.current().draft).toMatchObject({ memoryIds: [lisbon], curated: false });
    book.current().add(sintra!);
    await vi.waitFor(() => expect(kept().entries).toHaveLength(2));
    book.unmount();
    const hike = importText('hike.kml', kml(place('Ericeira', -9.41)));
    const ericeira = hike.items[0]!.id;
    book = open(trip, hike);
    expect(book.current().draft).toMatchObject({ memoryIds: [lisbon, sintra, ericeira], travel: [{ fromId: lisbon, toId: ericeira, mode: 'bike' }] });
    book.unmount();
  });

  it('keeps a way when somebody writes about one of its ends in a newer version of the file', async () => {
    keep('local-imports', ['trip_0', 'trip_1'], { travel: [{ fromId: 'trip_0', toId: 'trip_1', mode: 'bike' }] });
    let book = open(trip);
    book.current().setTitle('Spring');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Spring' }));
    book.unmount();
    const newer = importText('trip.kml', kml(place('Lisbon', -9), place('Sintra', -9.4), place('Evora', -7.9)));
    const [fromId, toId] = newer.items.map(({ id }) => id);
    book = open(newer);
    book.current().setCaption(fromId!, 'So much light.');
    await vi.waitFor(() => expect(book.current().draft.captions).toHaveLength(1));
    expect(book.current().draft).toMatchObject({ memoryIds: [fromId, toId], travel: [{ fromId, toId, mode: 'bike' }] });
    book.unmount();
  });

  /** Two files that used the same ids. */
  const [first, second] = ['Bench', 'Bakery'].map((name, i) => importText(`2024050${i + 1}_walk.kml`, kml(place(name, i), place(`${name} 2`, i + 0.5))));

  it('has its own places again after it was shown at those of another file that uses the same ids', async () => {
    keep('local-imports', ['_walk_0'], { captions: [{ id: '_walk_0', text: 'So quiet.' }] });
    const at = ({ id }: Item) => ({ memoryIds: [id], captions: [{ id, text: 'So quiet.' }] });
    let book = open(second!);
    expect(book.current().draft).toMatchObject(at(second!.items[0]!));
    book.current().add(second!.items[1]!.id);
    await vi.waitFor(() => expect(kept().entries).toHaveLength(2));
    book.unmount();
    // A story that they exported from a map with such a file has its places with the ids from then.
    const exported = { ...first!.items[0]!, title: 'The old bench', id: '_walk_0' };
    for (const [file, item] of [[told('exported', [exported], []), exported], [first!, first!.items[0]!]] as const) {
      book = open(file);
      expect(book.current().draft).toMatchObject(at(item));
      book.unmount();
    }
    // What they write there is about what they see there.
    book = open(second!);
    book.current().setCaption(second!.items[0]!.id, 'Fresh bread.');
    await vi.waitFor(() => expect(kept().entries).toContainEqual(expect.objectContaining({ caption: 'Fresh bread.' })));
    book.unmount();
    book = open(first!);
    expect(book.current()).toMatchObject({ draft: { memoryIds: [] }, away: [{ title: 'Bakery', words: 'Fresh bread.' }, { title: 'Bakery 2' }] });
    book.unmount();
  });

  it.each(['remove', 'clear'] as const)('does not come from another file to a place there that somebody has just taken out (%s)', async (what) => {
    keep('local-imports', ['_walk_0'], { captions: [{ id: '_walk_0', text: 'So quiet.' }] });
    let book = open(first!);
    book.current().setTitle('Walks');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Walks' }));
    book.unmount();
    book = open(first!, second!);
    const bakery = second!.items[0]!.id;
    book.current().setCaption(bakery, 'Fresh bread.');
    await vi.waitFor(() => expect(kept().entries).toHaveLength(2));
    book.unmount();
    book = open(second!);
    const away = [{ title: 'Bench', words: 'So quiet.' }];
    expect(book.current()).toMatchObject({ draft: { captions: [{ id: bakery, text: 'Fresh bread.' }] }, away });
    book.current()[what](bakery as never);
    await vi.waitFor(() => expect(book.current()).toMatchObject({ draft: { memoryIds: [] }, away }));
    book.unmount();
    book = open(first!);
    expect(book.current().draft.captions).toEqual([{ id: first!.items[0]!.id, text: 'So quiet.' }]);
    book.unmount();
  });

  it('keeps what they write about a place that is in it twice, once from then and once from another file', async () => {
    const home = place('Home', 0).replace(/<TimeStamp>.*<.TimeStamp>/s, '');
    const [first, second] = ['Bench', 'Bakery'].map((name, i) => importText(`2024050${i + 1}_walk.kml`, kml(home, place(name, i + 1))));
    keep('local-imports', ['_walk_0'], { captions: [{ id: '_walk_0', text: 'The door.' }] });
    let book = open(first!, second!);
    expect(book.current().draft.memoryIds).toEqual([second!.items[0]!.id]);
    const { id } = first!.items[0]!;
    book.current().add(id);
    await vi.waitFor(() => expect(kept().entries).toHaveLength(2));
    book.unmount();
    const says = (text: string) => ({ memoryIds: [id], captions: [{ id, text }] });
    book = open(first!);
    expect(book.current().draft).toMatchObject(says('The door.'));
    book.current().setCaption(id, 'The blue door.');
    await vi.waitFor(() => expect(JSON.stringify(kept())).toContain('The blue door.'));
    book.unmount();
    book = open(first!);
    expect(book.current().draft).toMatchObject(says('The blue door.'));
    book.unmount();
  });

  it('of their own map is there beside the story file that they saved of that map', () => {
    keep('local-imports', ['trip_0'], { captions: [{ id: 'trip_0', text: 'So much light.' }] });
    const book = open(trip, told('local-imports'));
    expect(book.current().draft.captions).toEqual([{ id: lisbon, text: 'So much light.' }]);
    book.unmount();
  });

  it('has the place that the last of two stories gave an id', () => {
    const [porto, faro] = [41, 37].map((lat) => told(`at ${lat}`, [{ id: 'harbor', type: 'marker', title: 'Harbor', time: '2026-05-01', position: { lat, lon: -8 } }], []));
    keep('local-imports', ['harbor']);
    const book = open(porto!, faro!);
    expect(book.current().draft.memoryIds).toEqual([`harbor-${faro!.key}`]);
    book.unmount();
  });

  it('has the name of a journey that is made of scenes alone, until somebody takes it away', async () => {
    keep('local-imports', [], { title: 'Spring' });
    let book = open(trip);
    expect(book.current().draft.title).toBe('Spring');
    book.current().setTitle('');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: '' }));
    book.unmount();
    book = open(trip);
    expect(book.current().draft.title).toBe('');
    book.unmount();
  });

  it('counts a place once that is in it twice, with all that was written about it', async () => {
    keep('local-imports', ['trip_0', lisbon!, 'trip_1'], { captions: [{ id: 'trip_0', text: 'Light.' }, { id: lisbon, text: 'So much light.' }] });
    const book = open(trip);
    expect(book.current().draft).toMatchObject({ memoryIds: [lisbon, sintra], captions: [{ id: lisbon, text: 'Light.\nSo much light.' }] });
    book.current().add(sintra!);
    book.current().setTitle('Spring');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Spring', entries: [{ id: lisbon }, { id: sintra }] }));
    book.unmount();
  });

  it('of a second story shows what is its own where both use the same ids', async () => {
    keep('porto', ['1'], { captions: [{ id: '1', text: 'Rain.' }] });
    keep('faro', ['1', '2'], { captions: [{ id: '1', text: 'Sun.' }], travel: [{ fromId: '1', toId: '2', mode: 'bike' }] });
    const [porto, faro] = [told('porto', [], ['1']), told('faro', [], ['1', '2'])];
    const own = `1-${faro.key}`;
    expect(map(porto, faro).baseStory!.scenes.map(({ id, title }) => [id, title])).toEqual([['1', 'porto 1'], [own, 'faro 1'], ['2', 'faro 2']]);
    let book = open(porto, faro);
    expect(book.current().draft).toMatchObject({
      memoryIds: ['1', own, '2'], captions: [{ id: '1', text: 'Rain.' }, { id: own, text: 'Sun.' }],
      travel: [{ fromId: own, toId: '2', mode: 'bike' }],
    });
    book.current().setTitle('Coast');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Coast' }));
    book.unmount();
    book = open(faro);
    expect(book.current()).toMatchObject({ draft: { memoryIds: ['1', '2'], captions: [{ id: '1', text: 'Sun.' }] }, away: [{ title: 'porto 1', words: 'Rain.' }] });
    book.unmount();
    // A newer version of the first one no longer has it.
    stored.delete('atlas.scrapbook.v2:local-imports');
    book = open(told('porto', [], ['3']), faro);
    expect(book.current()).toMatchObject({ draft: { memoryIds: ['1', '2'], captions: [{ id: '1', text: 'Sun.' }] }, away: [{ words: 'Rain.' }] });
    book.unmount();
  });

  it('of a story stays with its places in every version, and shows nothing at what another story has under the same id', async () => {
    keep('porto', ['harbor'], { captions: [{ id: 'harbor', text: 'Rain.' }] });
    const harbor = (story: string, title: string, lat: number) => told(story, [{ id: 'harbor', type: 'marker', title, time: '2026-05-01T10:00:00Z', position: { lat, lon: -8 } }], []);
    const [porto, faro] = [harbor('porto', 'Porto harbor', 41), harbor('faro', 'Faro harbor', 37)];
    let book = open(porto, faro);
    book.current().setTitle('Coast');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Coast', entries: [{ caption: 'Rain.' }] }));
    book.unmount();
    book = open(faro);
    expect(book.current()).toMatchObject({ draft: { memoryIds: [] }, away: [{ title: 'Porto harbor', words: 'Rain.' }] });
    book.unmount();
    for (const version of [porto, harbor('porto', 'The old harbor', 41)]) {
      book = open(version);
      expect(book.current().draft.captions).toEqual([{ id: 'harbor', text: 'Rain.' }]);
      book.unmount();
    }
  });

  it('of their own map has no words at what another story calls the same, once it is known what they are about', async () => {
    keep('local-imports', ['harbor'], { captions: [{ id: 'harbor', text: 'Rain.' }] });
    const [porto, faro] = [['porto', 41], ['faro', 37]].map(([id, lat]) =>
      told(id as string, [{ id: 'harbor', type: 'marker', title: `${id} harbor`, time: '2026-05-01T10:00:00Z', position: { lat: lat as number, lon: -8 } }], []));
    // Beside a map file it is on their own map.
    let book = open(porto!, trip);
    expect(book.current().draft.captions).toEqual([{ id: 'harbor', text: 'Rain.' }]);
    await vi.waitFor(() => expect(kept()).toMatchObject({ entries: [{ caption: 'Rain.' }] }));
    book.unmount();
    book = open(faro!, trip);
    expect(book.current()).toMatchObject({ draft: { memoryIds: [] }, away: [{ title: 'porto harbor', words: 'Rain.' }] });
    book.unmount();
  });

  it('of a story that was made anew since has no words at another photo, once somebody changed the scrapbook', async () => {
    const photo = (title: string, time: string, lat: number) => importText('porto.json', JSON.stringify({
      ...sample, id: 'porto', scenes: [{ id: 'scene_auto_0', title, time, camera: { location: { lat, lon: -8 } } }],
    }));
    keep('porto', ['scene_auto_0'], { captions: [{ id: 'scene_auto_0', text: 'So wide.' }] });
    let book = open(photo('The river', '2026-05-02T10:00:00Z', 41));
    book.current().setTitle('Porto');
    await vi.waitFor(() => expect(kept()).toMatchObject({ title: 'Porto', entries: [{ caption: 'So wide.' }] }));
    book.unmount();
    book = open(photo('Breakfast', '2026-05-01T08:00:00Z', 41.2));
    expect(book.current()).toMatchObject({ draft: { memoryIds: [] }, away: [{ title: 'The river', words: 'So wide.' }] });
    book.unmount();
  });

  it('has a scene that somebody made beside a story, in the file that they exported', () => {
    keep('porto', ['atlas-scene-3f9a2c01'], { captions: [{ id: 'atlas-scene-3f9a2c01', text: 'My own.' }] });
    const book = open(told('porto'), told('copy', [], ['atlas-scene-3f9a2c01']));
    expect(book.current().draft.captions).toEqual([{ id: 'atlas-scene-3f9a2c01', text: 'My own.' }]);
    book.unmount();
  });

  it('does not wait for what somebody made here and deleted since, but lists what they wrote about it', () => {
    const ids = ['draw-marker-3', 'atlas-scene-3f9a2c01', 'trip_0'];
    keep('local-imports', ids);
    let book = open();
    expect(book.current()).toMatchObject({ count: 1, away: [{ id: 'trip_0' }] });
    book.unmount();
    // It can be in a file as well.
    keep('local-imports', ids, { captions: [{ id: 'draw-marker-3', text: 'Our tree.' }] });
    book = open();
    expect(book.current()).toMatchObject({ count: 2, away: [{ id: 'draw-marker-3', words: 'Our tree.' }, { id: 'trip_0' }] });
    book.unmount();
  });

  it('lists once what is in two of them under one id', () => {
    keep('local-imports', ['harbor'], { captions: [{ id: 'harbor', text: 'Rain.' }] });
    keep('porto', ['harbor'], { captions: [{ id: 'harbor', text: 'Sun.' }] });
    const book = open(told('porto'));
    expect(book.current().away).toEqual([{ id: 'harbor', words: 'Rain.\nSun.' }]);
    book.unmount();
  });

  it('of a story file joins the one of their map, whatever that has by then', async () => {
    keep('local-imports', []);
    keep('porto', ['porto-1'], { title: 'Porto', captions: [{ id: 'porto-1', text: 'Rain.' }], curated: true });
    keep('faro', ['faro-2'], { title: 'Faro' });
    let book = open(told('porto'));
    expect(book.current().draft).toMatchObject({ title: 'Porto', memoryIds: ['porto-1'], captions: [{ id: 'porto-1', text: 'Rain.' }], curated: true });
    book.current().add('porto-2');
    book.current().setCurated(true);
    await vi.waitFor(() => expect(kept()).toMatchObject({ entries: [{}, {}], curated: true }));
    book.unmount();
    book = open(told('porto'), told('faro'));
    expect(book.current().draft).toMatchObject({ title: 'Porto', memoryIds: ['porto-1', 'porto-2', 'faro-2'], curated: false });
    book.unmount();
  });

  it('that somebody emptied stays empty, and comes back with Undo', async () => {
    keep('porto', ['porto-1', 'porto-2'], { title: 'Porto' });
    const before = stored.get('atlas.scrapbook.v1:porto');
    let book = open(told('porto'));
    book.current().clear();
    await vi.waitFor(() => expect(book.current().draft).toMatchObject({ title: '', memoryIds: [] }));
    book.unmount();
    book = open(told('porto'));
    expect(book.current().draft).toMatchObject({ title: '', memoryIds: [] });
    book.current().add('porto-2');
    await vi.waitFor(() => expect(book.current().count).toBe(1));
    book.current().clear();
    await vi.waitFor(() => expect(book.current().count).toBe(0));
    book.current().undo!.run();
    await vi.waitFor(() => expect(book.current().draft.memoryIds).toEqual(['porto-2']));
    expect(stored.get('atlas.scrapbook.v1:porto')).toBe(before);
    book.unmount();
  });

  it('that changed while Atlas was back at that version brings what is new, and nothing that was taken out', async () => {
    keep('porto', ['1', '2']);
    const porto = told('porto', [], ['1', '2', '3']);
    let book = open(porto);
    book.current().remove('2');
    await vi.waitFor(() => expect(kept().entries).toHaveLength(1));
    book.unmount();
    keep('porto', ['1', '2', '3']);
    keep('local-imports', []);
    book = open(porto);
    expect(book.current().draft.memoryIds).toEqual(['1', '3']);
    book.unmount();
  });

  /** `then` is in it, somebody changes it here, and after that it is `since` in that version. */
  const between = async (then: object, here: (book: ReturnType<typeof useScrapbook>) => void, since: object) => {
    stored.clear();
    const porto = told('porto', [], ['1', '2', '3']);
    keep('porto', ['1', '2'], then);
    let book = open(porto);
    here(book.current());
    await vi.waitFor(() => expect(kept()).not.toBeNull());
    book.unmount();
    keep('porto', ['1', '2'], since);
    book = open(porto);
    const { draft } = book.current();
    book.unmount();
    return draft;
  };

  it('has what somebody wrote last, in whichever version, and both where they wrote in both', async () => {
    const words = (text: string) => ({ captions: [{ id: '1', text }] });
    expect(await between(words('Rain.'), (book) => book.add('3'), words('More rain.'))).toMatchObject(words('More rain.'));
    expect(await between(words('Rain.'), (book) => book.setCaption('1', 'Fog.'), words('Rain.'))).toMatchObject(words('Fog.'));
    expect(await between(words('Rain.'), (book) => book.setCaption('1', 'Fog.'), words('More rain.'))).toMatchObject(words('Fog.\nMore rain.'));
    expect((await between(words('Rain.'), (book) => book.remove('1'), {})).memoryIds).toEqual(['2']);

    const way = (mode: string) => ({ travel: [{ fromId: '1', toId: '2', mode }] });
    expect(await between(way('bike'), (book) => book.add('3'), way('train'))).toMatchObject(way('train'));
    expect(await between(way('bike'), (book) => book.setTravel('1', '2', 'car'), way('train'))).toMatchObject(way('car'));

    expect(await between({ title: 'Porto' }, (book) => book.add('3'), { title: 'Spring' })).toMatchObject({ title: 'Spring' });
    expect(await between({ title: 'Porto' }, (book) => book.setTitle('The coast'), { title: 'Spring' })).toMatchObject({ title: 'The coast' });
  });
});

it('a scene from then shows its place, and is kept as it was', async () => {
  const scenes: Scene[] = [{ id: 'a', title: 'The light', itemIds: ['trip_0'] }, { id: 'b', title: 'Later' }];
  stored.set('atlas.scenes.v1', JSON.stringify({ v: 1, scenes, adoptedFrom: null }));
  const { baseStory, names } = map(trip);
  const pictures = showable(baseStory!, names);
  const deck = use(() => useScenes(null, { map: pictures }));
  await vi.waitFor(() => expect(deck.current().scenes).toEqual([{ id: 'a', title: 'The light', itemIds: [lisbon] }, scenes[1]]));
  deck.current().update('b', { title: 'Much later' });
  await vi.waitFor(() => expect(deck.current().scenes[1]!.title).toBe('Much later'));
  expect(JSON.parse(stored.get('atlas.scenes.v1')!).scenes[0]).toEqual(scenes[0]);
  const [scene] = deck.current().toStory(baseStory)!.scenes;
  expect(storyEntities(baseStory!).some(({ id }) => id === scene!.itemIds![0])).toBe(true);
  deck.unmount();
});

it('a story file that kept the places of a map file then shows them once beside it, and so do its scenes', () => {
  const kept = importText('My map.json', JSON.stringify({ ...sample, id: 'local-imports', items: before, scenes: [
    { id: 'a', title: 'The light', itemIds: ['trip_0'] }, { id: 'b', title: 'Elsewhere', itemIds: ['else'] },
  ] }));
  for (const files of [[trip, kept], [kept, trip]]) {
    const { items, scenes } = map(...files).baseStory!;
    expect(items!.map(({ id }) => id).sort()).toEqual([lisbon, sintra, cascais].sort());
    expect(scenes.map(({ itemIds }) => itemIds)).toEqual([[lisbon], ['else']]);
  }
  // Another file with the same name has another place under the same id. A story can have one with the same title.
  expect(map(other, kept).baseStory!.items).toHaveLength(4);
  const usa = told('usa', [{ ...before[0]!, position: { lat: 41.6, lon: -73 } } as Item]);
  expect(map(trip, usa).baseStory!.items!.filter(({ title }) => title === 'Lisbon')).toHaveLength(2);
});

/** That version said of each place that it was a photo, and a photo without a date comes back with one. */
const sentThen = ({ items }: typeof trip) => planExport({
  ...sample, id: 'companion-memory', items: items.map((item, i) => ({ ...item, id: before[i]!.id })),
}).media.map((event) => ({ ...event, eventType: 'atlas-media' }));
/** What a Memory makes of the events that Atlas sent it. */
const memoryOf = (sent: object[]): Story => memoryToStory({ search: { edges: sent.map((event, i) => ({ node: {
  __typename: 'EventType', id: `e${i}`, participantEntityIds: [], ...event,
} })) } } as never);

it('a place that went to a Memory then is on the map once', () => {
  const memory = memoryOf(sentThen(trip));
  expect(memory.items).toHaveLength(3);
  expect(resolveImportedStory(memory, false, [trip]).baseStory!.items!.map((item) => item.id)).toEqual([lisbon, sintra, cascais]);
  // Another file with the same name has another place under the same id. Another app can have sent a photo of that moment.
  expect(resolveImportedStory(memory, false, [other]).baseStory!.items).toHaveLength(4);
  const photo = { ...sentThen(trip)[0], eventType: 'photo', sourceSystem: 'phone', sourceId: 'IMG_1', metadata: {} };
  expect(resolveImportedStory(memoryOf([photo]), false, [trip]).baseStory!.items).toHaveLength(4);
});

it('so is one without a time of day, which that version sent as it was, or without any date', () => {
  const file = (when: string) => importText('trip.kml', kml(place('Lisbon', -9).replace(/<TimeStamp>.*<.TimeStamp>/s, when)));
  /** The Memory read a day as the midnight at its beginning, in UTC. A place without one got the day on which the map began. */
  const pins = (startTime: string, when: string) => {
    const now = file(when);
    return resolveImportedStory(memoryOf([{ ...sentThen(now)[0], startTime }]), false, [now]).baseStory!.items!.length;
  };
  expect(pins('2026-04-03T00:00:00.000Z', '<TimeStamp><when>2026-04-03</when></TimeStamp>')).toBe(1);
  expect(pins('2026-04-01T00:00:00.000Z', '<TimeStamp><when>2026-04</when></TimeStamp>')).toBe(1);
  expect(pins('2026-04-03T17:00:00.000Z', '<TimeStamp><when>2026-04-03T17:00:00</when></TimeStamp>')).toBe(1);
  expect(pins('2019-06-17T19:00:00.000Z', '')).toBe(1);
  // Somebody has given it another day since.
  for (const day of ['2026-04-04', '2026-05-01'])
    expect(pins('2026-04-03T00:00:00.000Z', `<TimeStamp><when>${day}</when></TimeStamp>`)).toBe(2);
});

it('so is one that "Import from Memory" brings back as it was then', async () => {
  const memory = await startFakeMemory({ events: [] });
  const source = { url: memory.url };
  expect((await exportStoryToMemory(source, { ...sample, id: 'companion-memory', items: before })).ok).toBe(true);
  const { story } = await importFromMemory(source);
  await memory.close();
  expect(story!.items!.map(({ id }) => id)).toEqual(before.map(({ id }) => id));
  const { baseStory, names } = resolveImportedStory(story, false, [trip]);
  expect(baseStory!.items!.map(({ id }) => id)).toEqual([lisbon, sintra, cascais]);
  expect(names.ids.get('trip_0')).toBe(lisbon);
  expect(resolveImportedStory(story, false, [other]).baseStory!.items).toHaveLength(4);
});
