/** What people made with version 0.3.4 and earlier, when the ids of places from a file did not end in the key of that file. */
import { memoryToStory, storyEntities, type Item, type Scene, type Story } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { planExport, withoutEventsOf } from '../src/memory/export.js';
import { useScenes } from '../src/scenes/index.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { use } from './mount.js';

const place = (name: string, lon: number, id = '') => `<Placemark${id}><name>${name}</name>
  <TimeStamp><when>2026-04-03T17:00:00Z</when></TimeStamp><Point><coordinates>${lon},38</coordinates></Point></Placemark>`;
const kml = (...places: string[]) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${places.join('')}</Document></kml>`;
const trip = importText('trip.kml', kml(place('Lisbon', -9), place('Sintra', -9.4), place('Cascais', -9.42, ' id="cascais"')));
const other = importText('trip.kml', kml(place('Porto', -8.6)));
const [lisbon, sintra, cascais] = trip.items.map((item) => item.id);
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
  it('lead to the same places', () => {
    expect([...map(trip).earlier.ids]).toEqual([['trip_0', lisbon], ['trip_1', sintra], ['cascais', cascais]]);
    expect(map(told('porto')).earlier.ids.size).toBe(0);
  });

  it('stay with what has them today, and with the file that came first', () => {
    const exported = told('porto', [{ id: 'trip_1', type: 'marker', position: { lat: 38, lon: -9.4 } }]);
    const { ids } = map(trip, exported, other).earlier;
    expect([...ids]).toEqual([['trip_0', lisbon], ['cascais', cascais]]);
  });
});

describe('a scrapbook from then', () => {
  const OWN = 'atlas.scrapbook.v1:local-imports';
  /** As that version wrote it, also with nothing in it once such a map was on the screen. */
  const keep = (scope: string, memoryIds: string[], more = {}) => stored.set(`atlas.scrapbook.v1:${scope}`,
    JSON.stringify({ title: '', visibility: 'private', memoryIds, curated: false, ...more }));
  const open = (...files: ReturnType<typeof importText>[]) => {
    const { earlier } = map(...files);
    return use(() => useScrapbook('local-imports', earlier));
  };

  it('has its places, words and ways again, and is not written before something changes', async () => {
    keep('local-imports', ['trip_0', 'hike_4', 'cascais'], {
      title: 'Spring', captions: [{ id: 'trip_0', text: 'So much light.' }], travel: [{ fromId: 'trip_0', toId: 'cascais', mode: 'bike' }],
    });
    const before = stored.get(OWN);
    const book = open(trip);
    expect(book.current().draft).toMatchObject({
      title: 'Spring', memoryIds: [lisbon, 'hike_4', cascais],
      captions: [{ id: lisbon, text: 'So much light.' }], travel: [{ fromId: lisbon, toId: cascais, mode: 'bike' }],
    });
    expect(stored.get(OWN)).toBe(before);
    book.current().remove(cascais!);
    await vi.waitFor(() => expect(JSON.parse(stored.get(OWN)!)).toMatchObject({ memoryIds: [lisbon, 'hike_4'], travel: [] }));
    book.current().undo!.run();
    await vi.waitFor(() => expect(book.current().draft.memoryIds).toEqual([lisbon, 'hike_4', cascais]));
    book.unmount();
  });

  it('counts a place once that is in it under both ids', async () => {
    keep('local-imports', ['trip_0', lisbon!, 'trip_1'], { captions: [{ id: 'trip_0', text: 'Light.' }, { id: lisbon, text: 'So much light.' }] });
    const before = stored.get(OWN);
    const book = open(trip);
    expect(book.current().draft).toMatchObject({ memoryIds: [lisbon, sintra], captions: [{ id: lisbon, text: 'So much light.' }] });
    book.current().add(sintra!);
    book.current().setTitle('Spring');
    await vi.waitFor(() => expect(book.current().draft.title).toBe('Spring'));
    expect(stored.get(OWN)).not.toBe(before);
    book.unmount();
  });

  it('of a second story shows what is its own where both use the same ids', () => {
    keep('porto', ['1'], { captions: [{ id: '1', text: 'Rain.' }] });
    keep('faro', ['1', '2'], { captions: [{ id: '1', text: 'Sun.' }], travel: [{ fromId: '1', toId: '2', mode: 'bike' }] });
    const [porto, faro] = [told('porto', [], ['1']), told('faro', [], ['1', '2'])];
    const own = `1-${faro.key}`;
    expect(map(porto, faro).baseStory!.scenes.map(({ id, title }) => [id, title])).toEqual([['1', 'porto 1'], [own, 'faro 1'], ['2', 'faro 2']]);
    const book = open(porto, faro);
    expect(book.current().draft).toMatchObject({
      memoryIds: ['1', own, '2'], captions: [{ id: '1', text: 'Rain.' }, { id: own, text: 'Sun.' }],
      travel: [{ fromId: own, toId: '2', mode: 'bike' }],
    });
    book.unmount();
  });

  it('of a story file joins the one of their map, whatever that has by then', async () => {
    keep('local-imports', []);
    keep('porto', ['porto-1'], { title: 'Porto', captions: [{ id: 'porto-1', text: 'Rain.' }], curated: true });
    keep('faro', ['faro-2']);
    let book = open(told('porto'));
    expect(book.current().draft).toMatchObject({ title: 'Porto', memoryIds: ['porto-1'], captions: [{ id: 'porto-1', text: 'Rain.' }], curated: true });
    book.current().add('porto-2');
    await vi.waitFor(() => expect(JSON.parse(stored.get(OWN)!).memoryIds).toEqual(['porto-1', 'porto-2']));
    book.unmount();
    book = open(told('porto'), told('faro'));
    expect(book.current().draft).toMatchObject({ title: 'Porto', memoryIds: ['porto-1', 'porto-2', 'faro-2'], curated: false });
    book.unmount();
  });

  it('that somebody emptied stays empty, and comes back with Undo', async () => {
    keep('porto', ['porto-1', 'porto-2']);
    const before = stored.get('atlas.scrapbook.v1:porto');
    let book = open(told('porto'));
    book.current().clear();
    await vi.waitFor(() => expect(book.current().count).toBe(0));
    book.unmount();
    book = open(told('porto'));
    expect(book.current().count).toBe(0);
    book.current().add('porto-2');
    await vi.waitFor(() => expect(book.current().count).toBe(1));
    book.current().clear();
    await vi.waitFor(() => expect(book.current().count).toBe(0));
    book.current().undo!.run();
    await vi.waitFor(() => expect(book.current().draft.memoryIds).toEqual(['porto-2']));
    expect(stored.get('atlas.scrapbook.v1:porto')).toBe(before);
    book.unmount();
  });
});

it('a scene from then shows its place, and is kept as it was', async () => {
  const scenes: Scene[] = [{ id: 'a', title: 'The light', itemIds: ['trip_0'] }, { id: 'b', title: 'Later' }];
  stored.set('atlas.scenes.v1', JSON.stringify({ v: 1, scenes, adoptedFrom: null }));
  const { baseStory, earlier } = map(trip);
  const deck = use(() => useScenes(null, { earlierIds: earlier.ids }));
  await vi.waitFor(() => expect(deck.current().scenes).toEqual([{ id: 'a', title: 'The light', itemIds: [lisbon] }, scenes[1]]));
  deck.current().update('b', { title: 'Much later' });
  await vi.waitFor(() => expect(deck.current().scenes[1]!.title).toBe('Much later'));
  expect(JSON.parse(stored.get('atlas.scenes.v1')!).scenes[0]).toEqual(scenes[0]);
  const [scene] = deck.current().toStory(baseStory)!.scenes;
  expect(storyEntities(baseStory!).some(({ id }) => id === scene!.itemIds![0])).toBe(true);
  deck.unmount();
});

it('a place that went to a Memory then is on the map once', () => {
  const sent = planExport({ ...sample, id: 'companion-memory', items: trip.items.map((item, i) => ({ ...item, id: ['trip_0', 'trip_1', 'cascais'][i]! })) });
  const memory = memoryToStory({ search: { edges: sent.media.map((event, i) => ({ node: {
    __typename: 'EventType', id: `e${i}`, participantEntityIds: [], ...event,
  } })) } } as never);
  expect(memory.items).toHaveLength(3);
  expect(withoutEventsOf(trip.items, memory).items).toHaveLength(3);
  expect(resolveImportedStory(memory, false, [trip]).baseStory!.items!.map((item) => item.id)).toEqual([lisbon, sintra, cascais]);
  // Another file with the same name has another place under the same id.
  expect(resolveImportedStory(memory, false, [other]).baseStory!.items).toHaveLength(4);
});
