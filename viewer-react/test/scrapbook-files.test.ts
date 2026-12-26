/** A scrapbook on somebody's own map, whose files come, change and go. What they collected stays with its place. */
import { memoryToStory, storyToKml, type Item, type Story } from '@companion-atlas/story';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { importText } from '../src/interop/importFile.js';
import { itemFromUpload } from '../src/interop/MediaUploadSection.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { planExport } from '../src/memory/export.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { settle, use } from './mount.js';

type File = ReturnType<typeof importText>;
const place = (name: string, lon: number, day = 3) => `<Placemark><name>${name}</name>
  <TimeStamp><when>2026-04-0${day}T17:00:00Z</when></TimeStamp><Point><coordinates>${lon},38</coordinates></Point></Placemark>`;
const kml = (...places: string[]) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${places.join('')}</Document></kml>`;
const undated = (name: string, lon: number) => place(name, lon).replace(/<TimeStamp>.*<.TimeStamp>/s, '');
const file = (name: string, ...places: string[]) => importText(name, kml(...places));
const trip = file('trip.kml', place('Lisbon', -9), place('Sintra', -9.4, 4));
/** The first of its two scenes can stand for places. */
const told = (id: string, lat: number, items: Item[] = [], itemIds?: string[]) => importText(`${id}.json`, JSON.stringify({
  schema: 'companion.atlas/story@1', id, title: id, items, scenes: [1, 2].map((n) => (
    { id: `scene-${n}`, title: `${id} ${n}`, time: `2026-05-0${n}T10:00:00Z`, camera: { location: { lat, lon: -8 } }, ...(n === 1 && { itemIds }) })),
}));
const sample = { schema: 'companion.atlas/story@1', id: 'sample', title: 'Sample', scenes: [], items: [] } as Story;

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); },
  });
});
afterEach(() => vi.unstubAllGlobals());

/** Atlas with these files on the map, over the sample or a Memory. */
function open(files: File[], base = sample, scope = 'local-imports') {
  const { baseStory, names } = resolveImportedStory(base, base === sample, files, true);
  const { memories, covered } = deriveModel(baseStory!);
  const onMap = { memories, covered, names, drafts: base === sample ? names.stories : [] };
  const book = use(() => useScrapbook(scope, onMap));
  const idOf = (title: string) => memories.find((memory) => memory.title === title)!.id;
  /** What the drawer lists, with the captions. */
  const lists = () => book.current().draft.memoryIds.map((id) => {
    const words = book.current().draft.captions.find((caption) => caption.id === id)?.text;
    return memories.find((memory) => memory.id === id)!.title + (words ? `: ${words}` : '');
  });
  return { ...book, idOf, lists, map: baseStory!, memories };
}
const saved = (scope = 'local-imports') => JSON.parse(stored.get(`atlas.scrapbook.v2:${scope}`) ?? 'null');

async function collect(files: File[], ...captions: [title: string, words: string][]) {
  const atlas = open(files);
  for (const [title, words] of captions) atlas.current().setCaption(atlas.idOf(title), words);
  await vi.waitFor(() => expect(atlas.lists()).toEqual(captions.map((one) => one.join(': '))));
  await vi.waitFor(() => expect(saved().entries).toHaveLength(captions.length));
  atlas.unmount();
}

it('beside the KML file that they exported from this map, and with that file alone', async () => {
  await collect([trip], ['Lisbon', 'So much light.']);
  let atlas = open([trip]);
  const copy = importText('My map.kml', storyToKml(atlas.map));
  atlas.unmount();

  atlas = open([trip, copy]);
  expect(atlas.map.items).toHaveLength(4);
  expect(atlas.current().draft.memoryIds).toEqual([trip.items[0]!.id]);
  atlas.current().add(trip.items[1]!.id);
  await vi.waitFor(() => expect(saved().entries).toHaveLength(2));
  atlas.unmount();
  for (const files of [[trip], [copy]]) {
    atlas = open(files);
    expect(atlas.lists()).toEqual(['Lisbon: So much light.', 'Sintra']);
    expect(atlas.current().away).toEqual([]);
    atlas.unmount();
  }
});

it('all that they wrote about one place in two files, also when that is long', async () => {
  const walk = importText('walk.kml', kml(place('Lisbon', -9)));
  const [first, second] = ['Light. ', 'Fog. '].map((words) => words.repeat(100).trim());
  let atlas = open([trip, walk]);
  const pins = atlas.memories.filter(({ title }) => title === 'Lisbon').map(({ id }) => id);
  [first, second].forEach((words, i) => atlas.current().setCaption(pins[i]!, words!));
  await vi.waitFor(() => expect(saved().entries).toHaveLength(2));
  atlas.unmount();
  atlas = open([walk]);
  expect(atlas.lists()).toEqual([`Lisbon: ${first}\n${second}`]);
  atlas.current().setCaption(pins[1]!, `${first}\n${second}\nAnd rain.`);
  await vi.waitFor(() => expect(atlas.lists()).toEqual([`Lisbon: ${first}\n${second}\nAnd rain.`]));
  atlas.current().setCaption(pins[1]!, 'Only rain.');
  await vi.waitFor(() => expect(atlas.lists()).toEqual(['Lisbon: Only rain.']));
  atlas.current().remove(pins[1]!);
  await vi.waitFor(() => expect(atlas.current().count).toBe(0));
  atlas.unmount();

  // One of them has the other in it.
  for (const texts of [['Light.', 'Light.\nAnd fog.'], ['Light.\nAnd fog.', 'Light.']]) {
    stored.clear();
    atlas = open([trip, walk]);
    texts.forEach((words, i) => atlas.current().setCaption(pins[i]!, words));
    await vi.waitFor(() => expect(saved().entries).toHaveLength(2));
    atlas.unmount();
    atlas = open([walk]);
    expect(atlas.lists()).toEqual(['Lisbon: Light.\nAnd fog.']);
    atlas.unmount();
  }
});

it('in its own file, also when that has changed and another one has the same place', async () => {
  const walk = (...more: string[]) => file('walk.kml', place('Lisbon', -9), ...more);
  let atlas = open([trip, walk()]);
  atlas.current().add(walk().items[0]!.id);
  await vi.waitFor(() => expect(saved().entries).toHaveLength(1));
  atlas.unmount();
  const newer = walk(place('Evora', -7.9));
  atlas = open([trip, newer]);
  expect(atlas.current().draft.memoryIds).toEqual([newer.items[0]!.id]);
  atlas.unmount();

  // With the other one alone it is there. What changes in its own file later leads back to that.
  atlas = open([trip]);
  expect(atlas.lists()).toEqual(['Lisbon']);
  atlas.current().setTitle('Spring');
  await vi.waitFor(() => expect(saved().title).toBe('Spring'));
  atlas.unmount();
  atlas = open([file('walk.kml', place('Lisboa', -9))]);
  expect(atlas.lists()).toEqual(['Lisboa']);
  atlas.unmount();
});

it('with a newer version of a file, in which places have moved, changed or gone', async () => {
  await collect([trip], ['Lisbon', 'So much light.'], ['Sintra', 'So much fog.']);
  let atlas = open([trip]);
  atlas.current().setTravel(atlas.idOf('Lisbon'), atlas.idOf('Sintra'), 'bike');
  await vi.waitFor(() => expect(saved().travel).toHaveLength(1));
  atlas.unmount();

  const one = place('Evora', -7.9);
  const newer = importText('trip.kml', kml(one, place('Lisbon', -9), place('Sintra', -9.4, 4)));
  atlas = open([newer]);
  expect(atlas.lists()).toEqual(['Lisbon: So much light.', 'Sintra: So much fog.']);
  expect(atlas.current().draft.travel).toEqual([{ fromId: atlas.idOf('Lisbon'), toId: atlas.idOf('Sintra'), mode: 'bike' }]);
  atlas.current().add(atlas.idOf('Lisbon'));
  await settle();
  expect(atlas.current().count).toBe(2);
  atlas.unmount();

  // Another name for one place. The other has another day, as it has in the file of another trip.
  atlas = open([importText('trip.kml', kml(place('Lisboa', -9), place('Sintra', -9.4, 5)))]);
  expect(atlas.lists()).toEqual(['Lisboa: So much light.']);
  expect(atlas.current().away).toMatchObject([{ title: 'Sintra', words: 'So much fog.' }]);
  atlas.unmount();

  atlas = open([importText('trip.kml', kml(one, place('Sintra', -9.4, 4)))]);
  expect(atlas.lists()).toEqual(['Sintra: So much fog.']);
  expect(atlas.current()).toMatchObject({ count: 2, away: [{ title: 'Lisbon', words: 'So much light.' }] });
  // What is not on the map stays when something else changes.
  atlas.current().remove(atlas.idOf('Sintra'));
  await vi.waitFor(() => expect(saved()).toMatchObject({ entries: [{ caption: 'So much light.' }], travel: [] }));
  atlas.unmount();
  atlas = open([newer]);
  expect(atlas.lists()).toEqual(['Lisbon: So much light.']);
  atlas.unmount();
});

/** Whether what somebody wrote about the first place of a file is at a place of another file, or waits. */
async function finds(from: File, ...cases: [to: File, title: string | undefined][]) {
  stored.clear();
  const { title } = deriveModel(resolveImportedStory(sample, true, [from], true).baseStory!).memories[0]!;
  await collect([from], [title, 'Words.']);
  for (const [to, now] of cases) {
    const atlas = open([to]);
    expect([to.items.map((item) => item.title), atlas.lists()]).toEqual([to.items.map((item) => item.title), now ? [`${now}: Words.`] : []]);
    expect(atlas.current().away).toMatchObject(now ? [] : [{ words: 'Words.' }]);
    atlas.unmount();
  }
}

it('after somebody corrected one thing about a place in its file, and not at another place there', () => finds(
  file('trip.kml', place('Hotel', -9), place('Sintra', -9.4, 4)),
  [file('trip (1).kml', place('Porto', -8.6), place('Hotel', -9)), 'Hotel'],
  // A photo of it has its place and its hour.
  [file('trip.kml', place('Breakfast', -9), place('Hotel', -9)), 'Hotel'],
  [file('trip.kml', place('Hotel Ibis', -9)), 'Hotel Ibis'],
  [file('trip.kml', place('Hotel Ibis', -9.003)), 'Hotel Ibis'],
  [file('trip.kml', place('Hotel', -8)), 'Hotel'],
  // A log of the days after that.
  [file('trip.kml', place('Hotel', -9, 5), place('Sintra', -9.4, 6)), undefined],
  [file('trip.kml', place('Sintra', -9.4, 4)), undefined],
  // Another trip.
  [file('walk.kml', place('Hotel', -9.003)), undefined],
  [file('walk.kml', place('Bar', -9)), undefined],
  [file('walk.kml', place('Hotel', -9)), 'Hotel'],
  [file('walk.kml', undated('Hotel', -9)), 'Hotel'],
));

it('after such a correction in a file where the places have other numbers since', async () => {
  const porto = place('Porto', -8.6);
  await finds(
    file('trip.kml', place('Hotel', -9), place('Sintra', -9.4, 4)),
    [file('trip.kml', porto, place('Hotel Ibis', -9)), 'Hotel Ibis'],
    [file('trip.kml', porto, place('Hotel', -8)), 'Hotel'],
    [file('trip.kml', porto, place('Hotel', -8), place('Hotel', -7)), undefined],
    [file('trip.kml', porto, place('Hotel Ibis', -9, 5)), undefined],
    [file('walk.kml', porto, place('Hotel Ibis', -9)), undefined],
  );
  // The file has fewer than before.
  await finds(file('trip.kml', place('Sintra', -9.4, 4), place('Hotel', -9)), [file('trip.kml', place('Hotel Ibis', -9)), 'Hotel Ibis']);
  // Without a date, only its place says that.
  await finds(
    file('trip.kml', undated('Cafe', -9)),
    [file('trip.kml', undated('Porto', -8.6), undated('Cafe Luso', -9)), 'Cafe Luso'],
    [file('trip.kml', undated('Porto', -8.6), undated('Cafe', -9.003)), undefined],
  );
  // Two were at one spot on that day, or had one name. Nobody knows whether this one is left, or the other.
  for (const other of [place('Dinner', -9), place('Hotel', -8)]) {
    await finds(file('trip.kml', place('Hotel', -9), other), [file('trip.kml', porto, other), undefined]);
  }
  await finds(file('trip.kml', undated('Cafe', -9), undated('Bar', -9)), [file('trip.kml', undated('Porto', -8.6), undated('Bar', -9)), undefined]);
});

it('and not where something else is that they wrote about', async () => {
  const hotel = place('Hotel', -9);
  const waits = async (files: File[], ...lists: string[]) => {
    const atlas = open(files);
    expect(atlas.lists()).toEqual(lists);
    expect(atlas.current().away).toMatchObject([{ title: 'Hotel', words: 'So quiet.' }]);
    atlas.unmount();
  };
  // At another place, whose title was corrected.
  await collect([file('trip.kml', hotel, place('Dinner', -9.003))], ['Hotel', 'So quiet.'], ['Dinner', 'So good.']);
  await waits([file('trip.kml', place('Supper', -9.003))], 'Supper: So good.');
  // At the same one, in another file.
  const dinner = file('walk.kml', place('Dinner', -9));
  stored.clear();
  await collect([file('trip.kml', hotel), dinner], ['Hotel', 'So quiet.'], ['Dinner', 'So good.']);
  await waits([file('trip.kml', place('Porto', -8.6), place('Dinner', -9))], 'Dinner: So good.');
});

it('after such a correction, whatever another file has at that spot, or under that title', async () => {
  const hotel = file('trip.kml', place('Hotel', -9));
  const porto = place('Porto', -8.6);
  for (const other of [place('Dinner', -9), place('Hotel', -8)]) {
    const walk = file('walk.kml', other);
    stored.clear();
    let atlas = open([hotel, walk]);
    atlas.current().setCaption(hotel.items[0]!.id, 'Words.');
    await vi.waitFor(() => expect(saved().entries).toHaveLength(1));
    atlas.unmount();
    for (const [newer, ...at] of [[file('trip.kml', porto, place('Hotel Ibis', -9)), 1], [file('trip.kml', porto, place('Hotel', -9.003)), 1], [file('trip.kml', porto)]] as [File, number?][]) {
      atlas = open([newer, walk]);
      expect(atlas.current().draft.memoryIds).toEqual(at.map((i) => newer.items[i!]!.id));
      atlas.unmount();
    }
  }
});

it('and not at the place that has its number once it is deleted, when that has words of its own', async () => {
  await collect([file('trip.kml', place('Hotel', -9), place('Beach', -9.003))], ['Hotel', 'So quiet.'], ['Beach', 'So wide.']);
  const atlas = open([file('trip.kml', place('Beach', -9.003))]);
  expect(atlas.lists()).toEqual(['Beach: So wide.']);
  expect(atlas.current().away).toMatchObject([{ title: 'Hotel', words: 'So quiet.' }]);
  atlas.unmount();
});

it('at what stands at its spot, but not in a file whose name says nothing here', async () => {
  await finds(
    file('Лиссабон.kml', undated('Hotel', -9)),
    [file('Лиссабон.kml', undated('Bar', -9)), 'Bar'],
    [file('Порту.kml', undated('Bar', -9)), undefined],
  );
  // Two systems write an accent in two ways.
  const [apart, one] = (['NFD', 'NFC'] as const).map((form) => 'Café.kml'.normalize(form));
  await finds(file(apart!, undated('Hotel', -9)), [file(one!, undated('Bar', -9)), 'Bar']);
});

it('after a correction of a place without a date, and not in another map that has the same name', () => finds(
  file('Untitled map.kml', undated('Point 1', -9), undated('Point 2', -9.4)),
  [file('Untitled map.kml', undated('Alfama', -9)), 'Alfama'],
  [file('Untitled map.kml', undated('Point 1', -9.003)), 'Point 1'],
  [file('Untitled map.kml', place('Point 1', -9)), 'Point 1'],
  [file('Untitled map.kml', undated('Alfama', -9.003)), undefined],
  [file('Untitled map.kml', undated('Point 1', 139.7), undated('Point 2', 139.8)), undefined],
  [file('Untitled map.kml', undated('Point 2', -9.4)), undefined],
  // Which of the two it was, nobody knows.
  [file('Untitled map.kml', undated('Point 1', -9.003), undated('Point 1', -9.006)), undefined],
));

it('among places that all have one name, or none', async () => {
  const spots = (...at: number[]) => file('My Places.kml', ...at.map((lon) => undated('Untitled Placemark', lon)));
  let atlas = open([spots(-9, -9.1, -9.2)]);
  atlas.memories.forEach(({ id, lon }) => atlas.current().setCaption(id, `At ${lon}.`));
  await vi.waitFor(() => expect(saved().entries).toHaveLength(3));
  atlas.unmount();
  atlas = open([spots(-9.1, -9.2)]);
  expect(atlas.current().draft.captions.map(({ id, text }) => [atlas.memories.find((memory) => memory.id === id)!.lon, text]))
    .toEqual([[-9.1, 'At -9.1.'], [-9.2, 'At -9.2.']]);
  expect(atlas.current().away).toMatchObject([{ words: 'At -9.' }]);
  atlas.unmount();

  // Those without a name are called after their number on the map.
  const nameless = (name: string, ...days: number[]) => file(name, ...days.map((day) => place('', -day, day).replace('<name></name>', '')));
  await finds(nameless('walk.kml', 3, 4), [nameless('copy.kml', 1, 3), 'Memory 2'], [nameless('copy.kml', 4, 5), undefined]);
});

it('also when a place changes a little in each version of its file', async () => {
  const first = file('trip.kml', undated('Lisbon', -9));
  await collect([first], ['Lisbon', 'So much light.']);
  for (const [title, lon] of [['Lisboa', -9], ['Lisboa', -9.003], ['Alfama', -9.003], ['Alfama', -9.006]] as const) {
    const atlas = open([file('trip.kml', undated(title, lon))]);
    expect(atlas.current().draft.captions).toHaveLength(1);
    // The next one is compared with this one, although nobody changes anything here.
    await vi.waitFor(() => expect(saved().entries).toMatchObject([{ from: { title, lon } }]));
    atlas.unmount();
  }
  // It has still the exact name that it had in the first one.
  const atlas = open([first]);
  expect(atlas.lists()).toEqual(['Lisbon: So much light.']);
  atlas.unmount();
});

it('at what a file itself calls the same, whatever two things about that have changed', async () => {
  const scene = (id: string, title: string, day: number, lat: number) => ({ id, title, time: `2026-05-0${day}T10:00:00Z`, camera: { location: { lat, lon: -8 } } });
  const story = (...scenes: object[]) => importText('porto.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'porto', title: 'Porto', scenes }));
  await finds(
    story(scene('arrival', 'Arrival', 1, 41)),
    [story(scene('arrival', 'Arriving', 2, 41)), 'Arriving'], [story(scene('arrival', 'Arrival', 2, 45)), 'Arrival'],
    [story(scene('arrival', 'Arriving', 1, 45)), 'Arriving'], [story(scene('arrival', 'Dinner', 2, 45)), undefined], [story(scene('dinner', 'Arrival', 2, 41)), undefined],
  );
  // One that is only a text.
  const words = (narrative: string) => story({ id: 'end', narrative });
  await finds(words('So we left.'), [words('And so we left.'), 'Memory 1'], [story({ id: 'start', narrative: 'So we left.' }), undefined]);
  // The server numbers the scenes that it makes from photos anew each time.
  await finds(story(scene('scene_auto_0', 'Hotel', 1, 41)), [story(scene('scene_auto_0', 'Hotel', 2, 41)), undefined]);
  // A KML or GeoJSON file can have ids too, or only numbers. Whoever counted can have taken out one since.
  const own = (id: string, name: string, day: number) => file('trip.kml', place(name, -9, day).replace('<Placemark', `<Placemark id="${id}"`));
  for (const id of ['hotel', '1746093600']) await finds(own(id, 'Hotel', 1), [own(id, 'Hotel Ibis', 2), 'Hotel Ibis']);
  for (const id of ['trip.1', 'place-1', 'place_1']) await finds(own(id, 'Hotel', 1), [own(id, 'Hotel Ibis', 2), undefined]);
  const second = (title: string, lat: number) => story({ id: 'scene-2', title, camera: { location: { lat, lon: -8 } } });
  await finds(second('Church', 41), [second('Bar', 41.003), undefined], [second('The church', 41), 'The church']);
});

it('with nothing but a title at that of its own story', async () => {
  const intro = (id: string) => importText(`${id}.json`, JSON.stringify({
    schema: 'companion.atlas/story@1', id, title: id, scenes: [{ id: `${id}-intro`, title: 'Introduction' }],
  }));
  await finds(intro('porto'), [intro('faro'), undefined], [intro('porto'), 'Introduction']);
});

it('with two stories that call their scenes the same, whichever of them is open', async () => {
  const [porto, faro] = [told('Porto', 41), told('Faro', 37)];
  await collect([porto, faro], ['Porto 1', 'Rain.'], ['Faro 1', 'Sun.']);
  for (const [files, lists] of [
    [[faro], ['Faro 1: Sun.']], [[porto], ['Porto 1: Rain.']], [[faro, porto], ['Porto 1: Rain.', 'Faro 1: Sun.']], [[trip], []],
  ] as const) {
    const atlas = open([...files]);
    expect(atlas.lists()).toEqual(lists);
    expect(atlas.current().away).toHaveLength(2 - lists.length);
    atlas.unmount();
  }
});

it('where a scene stands for a place, or a Memory has it', async () => {
  const river: Item = { id: 'river', type: 'marker', title: 'The river', time: '2026-05-01T10:00:00Z', position: { lat: 41, lon: -8 } };
  const porto = told('Porto', 41, [river], ['river']);
  stored.set('atlas.scrapbook.v1:local-imports', JSON.stringify({ memoryIds: ['river'], captions: [{ id: 'river', text: 'So wide.' }] }));
  let atlas = open([porto, trip]);
  expect(atlas.lists()).toEqual(['Porto 1: So wide.']);
  atlas.current().remove(atlas.idOf('Porto 1'));
  await vi.waitFor(() => expect(atlas.lists()).toEqual([]));
  atlas.unmount();

  // The scene came later, and went again.
  stored.clear();
  const without = told('Porto', 41, [river]);
  await collect([without, trip], ['The river', 'So wide.']);
  atlas = open([porto, trip]);
  expect(atlas.lists()).toEqual(['Porto 1: So wide.']);
  atlas.current().setTitle('Spring');
  await vi.waitFor(() => expect(saved().title).toBe('Spring'));
  atlas.unmount();
  const bridge: Item = { ...river, id: 'bridge', title: 'The bridge' };
  for (const shown of [undefined, ['bridge']]) {
    atlas = open([told('Porto', 41, [river, bridge], shown), trip]);
    expect(atlas.lists()).toEqual(['The river: So wide.']);
    atlas.unmount();
  }

  const event = { __typename: 'EventType', id: 'e0', participantEntityIds: [], eventType: 'photo', title: 'Lisbon', startTime: '2026-04-03T17:00:00Z',
    locationCoordinates: { type: 'Point', coordinates: [-9, 38] } };
  const memory = memoryToStory({ search: { edges: [{ node: event }] } } as never);
  atlas = open([trip], memory, 'memory');
  atlas.current().setCaption(trip.items[0]!.id, 'So much light.');
  await vi.waitFor(() => expect(saved('memory').entries).toHaveLength(1));
  atlas.unmount();
  atlas = open([], memory, 'memory');
  expect(atlas.lists()).toEqual(['Lisbon: So much light.']);
  atlas.unmount();
});

it('at a memory of their Companion Memory, for which the place in its file stands once that is open too', async () => {
  const sent = planExport({ ...sample, id: 'companion-memory', items: trip.items }).media;
  const memory = memoryToStory({ search: { edges: sent.map((event, i) => ({ node: { __typename: 'EventType', id: `e${i}`, participantEntityIds: [], ...event } })) } } as never);
  let atlas = open([], memory, 'memory');
  atlas.current().setCaption(atlas.idOf('Lisbon'), 'So much light.');
  await vi.waitFor(() => expect(saved('memory').entries).toHaveLength(1));
  atlas.unmount();
  atlas = open([trip], memory, 'memory');
  expect(atlas.memories).toHaveLength(2);
  expect(atlas.lists()).toEqual(['Lisbon: So much light.']);
  atlas.current().setCaption(atlas.idOf('Lisbon'), 'And wind.');
  await vi.waitFor(() => expect(atlas.lists()).toEqual(['Lisbon: And wind.']));
  atlas.unmount();
  atlas = open([], memory, 'memory');
  expect(atlas.lists()).toEqual(['Lisbon: And wind.']);
  atlas.unmount();

  // "Import from Memory" brings places with the ids that they had when they were sent, also with version 0.3.4.
  const imported = { ...sample, id: 'companion-memory', items: trip.items.map((item, i) => ({ ...item, id: `trip_${i}` })) };
  const other = file('trip.kml', place('Porto', -8.6), place('Braga', -8.4, 4));
  const all = [[], [trip], [other], [trip, other]];
  for (const [first, before] of [[[], false], ...all.map((files) => [files, true] as const)] as const) {
    stored.clear();
    if (before) stored.set('atlas.scrapbook.v1:memory', JSON.stringify({ memoryIds: ['trip_0'], captions: [{ id: 'trip_0', text: 'So much light.' }] }));
    for (const files of [[...first], ...all, []]) {
      atlas = open(files, imported, 'memory');
      if (!before && !saved('memory')) atlas.current().setCaption(atlas.idOf('Lisbon'), 'So much light.');
      await vi.waitFor(() => expect(saved('memory').entries).toEqual([{ id: 'trip_0', caption: 'So much light.' }]));
      expect(atlas.lists()).toEqual(['Lisbon: So much light.']);
      atlas.unmount();
    }
  }
  // So is what somebody writes there while Atlas is back at that version.
  stored.set('atlas.scrapbook.v1:memory', JSON.stringify({ memoryIds: ['trip_0'], captions: [{ id: 'trip_0', text: 'And wind.' }] }));
  atlas = open([other], imported, 'memory');
  await vi.waitFor(() => expect(saved('memory').entries).toEqual([{ id: 'trip_0', caption: 'And wind.' }]));
  atlas.unmount();
  stored.clear();
  const tree: Item = { id: 'draw-marker-3f9a2c01', type: 'marker', title: 'Our tree', time: '2026-04-05T10:00:00Z', position: { lat: 38, lon: -9 } };
  for (const [files, base] of [[[], { ...imported, items: [tree] }], [[told('copy', 41, [tree])], memory]] as [File[], Story][]) {
    atlas = open(files, base, 'memory');
    if (!files.length) atlas.current().setCaption(tree.id, 'We kissed here.');
    await vi.waitFor(() => expect(saved('memory')?.entries).toHaveLength(1));
    expect(atlas.lists()).toEqual(['Our tree: We kissed here.']);
    atlas.unmount();
  }
  stored.clear();

  // The scenes of a file are pins there.
  const [porto, faro] = [told('Porto', 41), told('Faro', 37)];
  atlas = open([porto, faro], memory, 'memory');
  atlas.current().setCaption(atlas.idOf('Faro 1'), 'Sun.');
  await vi.waitFor(() => expect(atlas.lists()).toContain('Faro 1: Sun.'));
  atlas.unmount();
  for (const [files, words] of [[[faro], true], [[porto], false], [[faro, porto], true]] as const) {
    atlas = open([...files], memory, 'memory');
    expect(atlas.lists()).toEqual(words ? ['Faro 1: Sun.'] : []);
    atlas.unmount();
  }
});

it('on a story from a link, whatever is opened over it', async () => {
  const linked = (id: string, more: object) => importText(`${id}.json`, JSON.stringify({ ...sample, id, title: id, ...more }));
  const harbor: Item = { id: 'trip_1', type: 'marker', title: 'Harbor', time: '2026-07-01T10:00:00Z', position: { lat: 43, lon: -8 } };
  for (const [story, title, id] of [
    [linked('deck', { scenes: [{ id: 'end', title: 'The end' }] }), 'The end', 'end'],
    // The second place of the trip had this id in version 0.3.4.
    [linked('places', { items: [harbor] }), 'Harbor', 'trip_1'],
  ] as const) {
    // The same story can be open as a file too.
    for (const files of [[story], [trip], []]) {
      const atlas = open(files, story.story!, story.story!.id);
      atlas.current().setCaption(atlas.idOf(title), `${files.length}`);
      await vi.waitFor(() => expect(saved(story.story!.id)?.entries).toEqual([{ id, caption: `${files.length}` }]));
      expect(atlas.lists()).toEqual([`${title}: ${files.length}`]);
      atlas.unmount();
    }
  }
  // So is what they wrote there with version 0.3.4, until the story is without that place.
  const places = (...items: Item[]) => linked('places', { items }).story!;
  stored.clear();
  stored.set('atlas.scrapbook.v1:places', JSON.stringify({ memoryIds: ['trip_1'], captions: [{ id: 'trip_1', text: 'So many boats.' }] }));
  // Another version of the story can be open over it.
  const other = linked('places', { items: [{ ...harbor, title: 'The harbor' }] });
  for (const [i, files] of [[trip], [], [other], [], [trip]].entries()) {
    const atlas = open(files, places(harbor), 'places');
    expect(atlas.lists()).toEqual(['Harbor: So many boats.']);
    atlas.current().setTitle(`${i}`);
    await vi.waitFor(() => expect(saved('places').title).toBe(`${i}`));
    atlas.unmount();
  }
  // Then it is not about what another file calls the same.
  const another = linked('another', { items: [{ ...harbor, title: 'Bakery', position: { lat: 40, lon: -9 } }] });
  for (const files of [[trip], [another]]) {
    const later = open(files, places({ ...harbor, id: 'beach', title: 'Beach' }), 'places');
    expect(later.lists()).toEqual([]);
    later.unmount();
  }
  // It has changed since: no file that somebody could open has what is gone.
  stored.set('atlas.scrapbook.v1:short', JSON.stringify({ memoryIds: ['start', 'end'], captions: [{ id: 'start', text: 'Off we go.' }] }));
  const short = linked('short', { scenes: [{ id: 'end', title: 'The end' }] }).story!;
  const atlas = open([], short, 'short');
  expect(atlas.current()).toMatchObject({ count: 1, away: [], draft: { memoryIds: ['end'] } });
  atlas.unmount();
});

it('with a place of one story and a scene of another that have the same id', async () => {
  const walks = told('Walks', 38, [{ id: 'lisbon', type: 'marker', title: 'Bakery', time: '2026-05-04T10:00:00Z', position: { lat: 38, lon: -9 } }]);
  const cities = importText('cities.json', JSON.stringify({ ...sample, id: 'cities', scenes: [
    { id: 'lisbon', title: 'A week in Lisbon', time: '2026-06-01T10:00:00Z', camera: { location: { lat: 38.7, lon: -9.1 } } }] }));
  await collect([walks, trip], ['Bakery', 'The best tarts.']);
  for (const files of [[walks, trip, cities], [cities, walks, trip]]) {
    const atlas = open(files);
    expect(atlas.lists()).toEqual(['Bakery: The best tarts.']);
    expect(atlas.memories.map(({ title }) => title)).toContain('A week in Lisbon');
    atlas.unmount();
  }
  // One story can do that too.
  stored.clear();
  const both = importText('both.json', JSON.stringify({ ...cities.story, id: 'both', items: walks.story!.items }));
  await collect([walks, both], ['A week in Lisbon', 'Too short.']);
  for (const files of [[both], [both, trip]]) {
    const atlas = open(files);
    expect(atlas.lists()).toEqual(['A week in Lisbon: Too short.']);
    atlas.unmount();
  }
});

it('with an older version of its file beside it, which has each unchanged place once', async () => {
  const newer = file('trip (1).kml', place('Porto', -8.6), place('Lisbon', -9), place('Sintra', -9.5, 4));
  let atlas = open([trip, newer]);
  expect(atlas.memories.map(({ title, lon }) => [title, lon]).sort()).toEqual([['Lisbon', -9], ['Porto', -8.6], ['Sintra', -9.4], ['Sintra', -9.5]]);
  atlas.current().setCaption(atlas.idOf('Lisbon'), 'So much light.');
  await vi.waitFor(() => expect(saved().entries).toHaveLength(1));
  atlas.unmount();
  // Its number in the newer one counts, as the next one comes from that.
  for (const [next, name] of [[newer, 'Lisbon'], [file('trip (2).kml', place('Porto', -8.6), place('Lisboa', -9)), 'Lisboa']] as const) {
    atlas = open([next]);
    expect(atlas.lists()).toEqual([`${name}: So much light.`]);
    atlas.unmount();
  }
  // Two that somebody has corrected since, each in another way.
  atlas = open([file('trip.kml', place('Porto', -8.6), place('Lisboa', -9)), file('trip (1).kml', place('Porto', -8.6), place('Lissabon', -9))]);
  expect(atlas.lists()).toEqual(['Lissabon: So much light.']);
  atlas.unmount();
  // So it is where the first of three is without it, or all have it.
  const [lisbon, porto, evora] = [place('Lisbon', -9), place('Porto', -8.6), place('Evora', -7.9)];
  for (const first of [file('trip.kml', evora), file('trip.kml', lisbon)]) {
    atlas = open([first, file('trip (1).kml', lisbon, porto), file('trip (2).kml', porto, lisbon, evora)]);
    expect(atlas.memories.map(({ title }) => title).sort()).toEqual(['Evora', 'Lisbon', 'Porto']);
    atlas.unmount();
  }
  // A newer one can have it twice.
  expect(open([file('trip.kml', place('Lisbon', -9)), file('trip (1).kml', place('Lisbon', -9), place('Lisbon', -9))]).memories).toHaveLength(2);
});

it('with the way between two scenes, whichever other story has the same ids', async () => {
  const [porto, faro] = [told('Porto', 41), told('Faro', 37)];
  await collect([porto, faro], ['Faro 1', 'Sun.'], ['Faro 2', 'Sea.']);
  const way = (atlas: ReturnType<typeof open>) => ({ fromId: atlas.idOf('Faro 1'), toId: atlas.idOf('Faro 2'), mode: 'bike' as const });
  let atlas = open([porto, faro]);
  atlas.current().setTravel(way(atlas).fromId, way(atlas).toId, 'bike');
  await vi.waitFor(() => expect(saved().travel).toHaveLength(1));
  atlas.unmount();
  for (const files of [[faro], [faro, porto], [porto, faro]]) {
    atlas = open(files);
    expect(atlas.current().draft.travel).toEqual([way(atlas)]);
    atlas.unmount();
  }
});

it('until they clear it: first what is on the map, then the rest', async () => {
  const hike = file('hike.kml', place('Ericeira', -9.41, 5), place('Mafra', -9.33, 6));
  // From version 0.3.4, which knows no titles, and so are the words of a file that was not open since.
  stored.set('atlas.scrapbook.v1:local-imports', JSON.stringify({ memoryIds: ['cave_0'], captions: [{ id: 'cave_0', text: 'So dark.' }] }));
  await collect([trip, hike], ['Lisbon', 'So much light.'], ['Ericeira', 'Cold water.'], ['Mafra', 'So many windows.']);
  let atlas = open([trip, hike]);
  const way = { fromId: atlas.idOf('Ericeira'), toId: atlas.idOf('Mafra'), mode: 'bus' as const };
  atlas.current().setTravel(way.fromId, way.toId, way.mode);
  await vi.waitFor(() => expect(saved().travel).toHaveLength(1));
  atlas.unmount();
  atlas = open([trip]);
  const rest = [{ title: 'Ericeira', words: 'Cold water.' }, { title: 'Mafra' }, { words: 'So dark.' }];
  expect(atlas.current()).toMatchObject({ count: 4, away: rest });
  atlas.current().clear();
  await vi.waitFor(() => expect(atlas.current()).toMatchObject({ count: 3, away: rest }));
  atlas.unmount();
  atlas = open([hike]);
  expect(atlas.lists()).toEqual(['Ericeira: Cold water.', 'Mafra: So many windows.']);
  expect(atlas.current().draft.travel).toEqual([way]);
  atlas.unmount();
  // A title is on the screen too.
  atlas = open([trip]);
  atlas.current().setTitle('Spring');
  await vi.waitFor(() => expect(atlas.current().draft.title).toBe('Spring'));
  atlas.current().clear();
  await vi.waitFor(() => expect(atlas.current()).toMatchObject({ count: 3, draft: { title: '' } }));
  // So are the scenes that they chose for the journey, but not a way from a scene to what is not on the map.
  atlas.current().setTravel(atlas.idOf('Lisbon'), way.fromId, 'walk');
  await vi.waitFor(() => expect(saved().travel).toHaveLength(2));
  atlas.current().clear(true);
  await vi.waitFor(() => expect(saved().travel).toHaveLength(1));
  expect(atlas.current()).toMatchObject({ count: 3, away: rest });
  atlas.current().setTravel(atlas.idOf('Lisbon'), way.fromId, 'walk');
  await vi.waitFor(() => expect(saved().travel).toHaveLength(2));
  atlas.current().clear();
  await vi.waitFor(() => expect(atlas.current().count).toBe(0));
  atlas.unmount();
  atlas = open([trip, hike, file('cave.kml', place('The cave', -9.5))]);
  expect(atlas.current()).toMatchObject({ count: 0, draft: { memoryIds: [] } });
  atlas.unmount();
});

it('until they take out what is not on the map, which leaves the rest as it is', async () => {
  const hike = file('hike.kml', place('Ericeira', -9.41, 5));
  stored.set('atlas.scrapbook.v1:local-imports', JSON.stringify({ memoryIds: ['cave_0'], captions: [{ id: 'cave_0', text: 'So dark.' }] }));
  await collect([trip, hike], ['Lisbon', 'So much light.'], ['Sintra', 'So green.'], ['Ericeira', 'Cold water.']);
  let atlas = open([trip, hike]);
  const [lisbon, sintra, ericeira] = ['Lisbon', 'Sintra', 'Ericeira'].map(atlas.idOf);
  atlas.current().setTravel(lisbon!, sintra!, 'train');
  atlas.current().setTravel(sintra!, ericeira!, 'bus');
  atlas.current().setTitle('Spring');
  await vi.waitFor(() => expect(saved()).toMatchObject({ title: 'Spring', travel: [{}, {}] }));
  atlas.unmount();

  atlas = open([trip]);
  const rest = [{ title: 'Ericeira', words: 'Cold water.' }, { words: 'So dark.' }];
  expect(atlas.current()).toMatchObject({ count: 4, away: rest });
  atlas.current().removeAway();
  await vi.waitFor(() => expect(atlas.current()).toMatchObject({ count: 2, away: [], undo: { what: 'several' } }));
  atlas.current().undo!.run();
  await vi.waitFor(() => expect(atlas.current()).toMatchObject({ count: 4, away: rest }));
  await vi.waitFor(() => expect(saved().entries).toHaveLength(3));
  atlas.current().removeAway();
  await vi.waitFor(() => expect(saved().entries).toHaveLength(2));
  atlas.unmount();

  atlas = open([trip, hike, file('cave.kml', place('The cave', -9.5))]);
  expect(atlas.lists()).toEqual(['Lisbon: So much light.', 'Sintra: So green.']);
  expect(atlas.current().draft).toMatchObject({ title: 'Spring', travel: [{ fromId: lisbon, toId: sintra, mode: 'train' }] });
  expect(atlas.current().away).toEqual([]);
  atlas.current().add(ericeira!);
  await vi.waitFor(() => expect(saved().entries).toHaveLength(3));
  atlas.unmount();
  atlas = open([trip]);
  atlas.current().removeAway();
  await vi.waitFor(() => expect(atlas.current().undo).toMatchObject({ what: 'one' }));
  atlas.unmount();
});

it('for a drawing or an uploaded photo, which have one id everywhere', async () => {
  const drawing: Item = { id: 'draw-marker-3f9a2c01', type: 'marker', title: 'Our tree', position: { lat: 38, lon: -9 } };
  const photo = itemFromUpload({ key: 'media/abc123', kind: 'image', url: 'https://example.test/abc123.jpg' }, 'IMG_1.jpg', { lat: 38, lon: -9 })!;
  const [copy, upload] = [told('copy', 41, [drawing]), { ...trip, fileName: 'IMG_1.jpg', key: 'abc', items: [photo] }];
  await collect([copy, upload, trip], ['Our tree', 'We kissed here.'], ['IMG_1.jpg', 'Grandma.']);
  // They clear the rest while the files with them are closed.
  const atlas = open([trip]);
  const rest = [{ title: 'Our tree', words: 'We kissed here.' }, { title: 'IMG_1.jpg', words: 'Grandma.' }];
  atlas.current().add(atlas.idOf('Lisbon'));
  await vi.waitFor(() => expect(atlas.current()).toMatchObject({ count: 3, away: rest }));
  atlas.current().clear();
  await vi.waitFor(() => expect(atlas.current()).toMatchObject({ count: 2, away: rest }));
  atlas.unmount();
  // They gave it another title and place before they exported it again.
  const later: Item = { ...drawing, title: 'The old tree', position: { lat: 38.2, lon: -9 } };
  for (const [tree, ...files] of [['Our tree', copy, upload], ['Our tree', upload, told('Another copy', 38, [drawing]), trip], ['The old tree', told('A later copy', 38, [later]), upload]] as [string, ...File[]][]) {
    const both = open(files);
    expect(both.lists().sort()).toEqual(['IMG_1.jpg: Grandma.', `${tree}: We kissed here.`]);
    both.unmount();
  }
});

it('under the name of its file, when it has none and that is not open', async () => {
  await collect([file('trip.kml', place('', -9).replace('<name></name>', ''))], ['Memory 1', 'So quiet.']);
  const atlas = open([]);
  expect(atlas.current().away).toEqual([expect.objectContaining({ title: 'trip.kml', words: 'So quiet.' })]);
  atlas.unmount();
});

it('that is damaged, with all that is right in it', async () => {
  const lisbon = { id: 'trip_0-abc', caption: 'So much light.', from: { name: 'trip.kml/0', title: 'Lisbon', lat: 38, lon: -9 } };
  stored.set('atlas.scrapbook.v2:local-imports', JSON.stringify({
    title: 5, entries: [null, 7, { id: 3 }, lisbon, { ...lisbon, caption: 'Rain.' }, { id: 'harbor', from: 'trip.kml' }],
    travel: [null, { fromId: 'harbor' }], curated: 'yes', joined: { 'local-imports/trip_0': 5 },
  }));
  const atlas = open([]);
  expect(atlas.current().draft).toEqual({ title: '', memoryIds: [], captions: [], travel: [], curated: false });
  expect(atlas.current().away).toEqual([{ id: 'trip_0-abc', title: 'Lisbon', words: 'Rain.' }]);
  atlas.current().setTitle('Spring');
  await vi.waitFor(() => expect(saved()).toEqual({ title: 'Spring', entries: [{ ...lisbon, caption: 'Rain.' }, { id: 'harbor' }], travel: [], curated: false, joined: {} }));
  atlas.unmount();
});
