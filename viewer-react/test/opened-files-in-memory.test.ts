/** Files that are open over a Memory which has their places already: after an export, and after a visit to VR. */
import { memoryToStory, storyEntities, type Item, type Story } from '@companion-atlas/story';
import { expect, it } from 'vitest';
import { fileKey, importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { asCorrected, planExport } from '../src/memory/export.js';
import { deriveModel } from '../src/model/atlasModel.js';

const opened = (name: string, text: string) => ({ ...importText(name, text), key: fileKey(name, text) });
const trail = opened('trail.kml', `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>
  <Placemark><name>Trail head</name><TimeStamp><when>2026-04-03T17:00:00Z</when></TimeStamp><Point><coordinates>-122.5,37.9,0</coordinates></Point></Placemark>
  <Placemark><name>Bench</name><Point><coordinates>-122.45,37.92,0</coordinates></Point></Placemark>
  <Placemark><name>The trail</name><LineString><coordinates>-122.5,37.9,0 -122.4,37.95,0</coordinates></LineString></Placemark></Document></kml>`);
const walk = opened('walk.gpx', `<gpx version="1.1" creator="t"><trk><name>Walk</name><trkseg>
  <trkpt lat="37.78" lon="-122.5"><time>2026-04-03T17:00:00Z</time></trkpt>
  <trkpt lat="37.79" lon="-122.48"><time>2026-04-03T18:00:00Z</time></trkpt></trkseg></trk></gpx>`);
const map = opened('my-map.story.json', JSON.stringify({
  schema: 'companion.atlas/story@1', id: 'local-imports', title: 'My map',
  scenes: [
    { id: 's1', title: 'Lookout', time: '2026-04-05T17:00:00Z', camera: { location: { lat: 37.7, lon: -122.3 }, pitch: -40, range: 2600 } },
    // What it shows is on the map already.
    { id: 's2', title: 'Coffee', time: '2026-04-04T19:00:00Z', camera: { location: { lat: 37.81, lon: -122.41 } }, itemIds: ['cafe-1'] },
  ],
  items: [{ id: 'cafe-1', type: 'marker', title: 'Harbor cafe', position: { lat: 37.81, lon: -122.41 }, time: { at: '2026-04-04T19:00:00Z' } }],
  media: [{ id: 'pier', kind: 'image', uri: 'https://atlas.example/pier.jpg', caption: 'Pier', capturedAt: '2026-04-04T20:00:00Z', location: { lat: 37.8, lon: -122.4 } }],
}));
const files = [trail, walk, map];

interface Row {
  id: string; sourceId?: string; title?: string; description?: string; startTime?: string; locationCoordinates?: object; locationName?: string; metadata?: { item: Item };
}
const memory = (rows: Row[]): Story => memoryToStory({ search: { edges: rows.map((row) => ({ node: {
  __typename: 'EventType', eventType: 'event', sourceSystem: 'phone', sharingLevel: 'private', participantEntityIds: [], metadata: {}, ...row,
} })) } } as never);
const woods: Row = { id: 'e0', title: 'Muir Woods', startTime: '2026-04-05T19:00:00Z', locationCoordinates: { type: 'Point', coordinates: [-122.58, 37.89] } };
/** What the Memory has once the whole map went there. It has one event for each `sourceId`. The map has only those that are `loaded`. */
function save(before: Row[], open = files, loaded = before): Row[] {
  const after = new Map(before.map((row) => [row.sourceId ?? row.id, row]));
  for (const event of planExport(resolveImportedStory(memory(loaded), false, open).baseStory!).media)
    after.set(event.sourceId, { id: `e${after.size}`, ...after.get(event.sourceId), ...event } as Row);
  return [...after.values()];
}
const rows = save([woods]);
const shown = (from: Row[], open = files) =>
  storyEntities(resolveImportedStory(memory(from), false, open).baseStory!).map((item) => `${item.title} (${item.type})`).sort();

it('shows each place once, and the lines and recordings whole', () => {
  expect(rows).toHaveLength(7);
  expect(shown(rows)).toEqual([
    'Bench (marker)', 'Harbor cafe (marker)', 'Lookout (marker)', 'Muir Woods (marker)', 'Pier (photo)', 'The trail (line)', 'Trail head (marker)', 'Walk (track)',
  ]);
});

it('shows what the Memory has once the files are closed', () => {
  expect(shown(rows, [])).toEqual([
    'Bench (marker)', 'Harbor cafe (marker)', 'Lookout (marker)', 'Muir Woods (marker)', 'Pier (marker)', 'Trail head (marker)', 'Walk (marker)',
  ]);
});

it('never hides what somebody moved or dated anew in their Memory', () => {
  const changed = rows.map((row) => row.title === 'Trail head' ? { ...row, startTime: '2026-04-02T17:00:00Z' }
    : row.title === 'Bench' ? { ...row, locationCoordinates: { type: 'Point', coordinates: [-122.46, 37.92] } } : row);
  const names = shown(changed, [trail]);
  expect(names.filter((name) => name === 'Trail head (marker)')).toHaveLength(2);
  expect(names.filter((name) => name === 'Bench (marker)')).toHaveLength(2);
  // Another name for it is still the same place.
  const renamed = rows.map((row) => row.title === 'Trail head' ? { ...row, title: 'The start' } : row);
  expect(shown(renamed, [trail])).toEqual(shown(rows, [trail]));
});

it('shows each place once beside the file that they exported from there', () => {
  const { baseStory } = resolveImportedStory(memory([woods]), false, files);
  const copy = opened('copy.json', JSON.stringify({ ...baseStory, id: 'copy' }));
  expect(copy.error).toBeUndefined();
  expect(shown([woods], [...files, copy])).toEqual(shown([woods]));
  // On somebody's own map, the event is one of the places in that file.
  const own = (open: typeof files) => storyEntities(resolveImportedStory(memory([]), true, open, true).baseStory!).map(({ title }) => title).sort();
  expect(own([map, copy])).toEqual(own([copy]));
  // Only the id is the same.
  const more = opened('more.json', JSON.stringify({ ...map.story, id: 'more', scenes: [], items: [{ ...map.story!.items![0], id: 'pier', title: 'The old pier' }] }));
  expect(own([trail, more])).toEqual(expect.arrayContaining(['Pier', 'The old pier']));
});

const place = (name: string, lon: number, day = 3) => `<Placemark><name>${name}</name>
  <TimeStamp><when>2026-04-0${day}T17:00:00Z</when></TimeStamp><Point><coordinates>${lon},38</coordinates></Point></Placemark>`;
const kml = (...places: string[]) => `<kml xmlns="http://www.opengis.net/kml/2.2"><Document>${places.join('')}</Document></kml>`;
const trip = opened('trip.kml', kml(place('Lisbon', -9), place('Sintra', -9.4)));
const longer = opened('trip.kml', kml(place('Porto', -8.6), place('Lisbon', -9), place('Sintra', -9.4)));
const titles = (from: Row[]) => from.map((row) => row.title).sort();

/** The same rows in every order. */
const orders = <T>(all: T[]): T[][] => all.length < 2 ? [all]
  : all.flatMap((one, i) => orders([...all.slice(0, i), ...all.slice(i + 1)]).map((others) => [one, ...others]));

it('gives a pin, a photo and a recording that begin at one place their own events again, in whatever order Memory has them', () => {
  const [time, spot] = ['2026-04-04T19:00:00Z', { lat: 38.71, lon: -9.14 }];
  const what = { title: 'Hotel Avenida', time: { at: time } };
  const path = [{ ...spot, time }, { lat: 38.72, lon: -9.15, time: '2026-04-04T20:00:00Z' }];
  const lisbon = opened('lisbon.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'lisbon', title: 'Lisbon', scenes: [], items: [
    { ...what, id: 'hotel', type: 'marker', position: spot },
    { ...what, id: 'front', type: 'photo', position: spot, media: { url: 'https://atlas.example/front.jpg' } },
    { ...what, id: 'room', type: 'photo', position: spot, media: { url: 'https://atlas.example/room.jpg' } },
    { ...what, id: 'way', type: 'track', path }] }));
  const walks = opened('walks.gpx', `<gpx version="1.1" creator="t"><wpt lat="38.71" lon="-9.14"><time>${time}</time><name>Hotel Avenida</name></wpt>
    <trk><name>Hotel Avenida</name><trkseg>${path.map((at) => `<trkpt lat="${at.lat}" lon="${at.lon}"><time>${at.time}</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
  for (const [file, count] of [[lisbon, 4], [walks, 2]] as const) {
    const saved = save([], [file]);
    expect(saved).toHaveLength(count);
    const kinds = (rows: Row[]) => rows.map(({ id, metadata }) => `${id} ${metadata!.item.type}`).sort();
    for (const rows of orders(saved)) expect(kinds(save(rows, [file]))).toEqual(kinds(saved));
    const then = saved.map((row) => ({ ...row, sourceId: `companion-memory:${row.metadata!.item.id.replace(/-\w+$/, '')}` }));
    for (const rows of orders(then)) expect(kinds(save(rows, [file]))).toEqual(kinds(saved));
  }
});

it('changes the same events when somebody saves again before the map has loaded them', () => {
  expect(save(rows, files, [woods]).map(({ id, title }) => [id, title])).toEqual(rows.map(({ id, title }) => [id, title]));
});

it('changes the same events after "Import from Memory", also with the file still open', () => {
  const saved = save([], [trip]);
  for (const change of [{ title: 'Lisboa' }, { description: 'By the river.' }, { startTime: '2026-04-04T17:00:00Z' }]) {
    const now = saved.map((row) => row.title === 'Lisbon' ? { ...row, ...change } : row);
    const imported = { ...memory([]), items: now.map((row) => asCorrected(row.metadata!.item, row)) };
    const { media } = planExport(resolveImportedStory(imported, false, [trip]).baseStory!);
    expect(media.map(({ sourceId }) => sourceId).sort()).toEqual(saved.map(({ sourceId }) => sourceId).sort());
  }
});

it('has each place of a file once, however often the file grows and is saved again', () => {
  const saved = save(save([], [trip]), [trip]);
  expect(titles(saved)).toEqual(['Lisbon', 'Sintra']);
  const grown = save(saved, [longer]);
  expect(titles(grown)).toEqual(['Lisbon', 'Porto', 'Sintra']);
  // Both versions can be open, and the places of the first one closed again.
  expect(shown(grown, [trip, longer])).toEqual(['Lisbon (marker)', 'Porto (marker)', 'Sintra (marker)']);
  expect(titles(save(grown, [trip, longer]))).toEqual(titles(grown));
});

it('has both of two places that are the same but for their text, and shows them again', () => {
  const twice = opened('twice.kml', kml(...['First.', 'Second.'].map((text) => place('Pier', -9).replace('</name>', `</name><description>${text}</description>`))));
  const saved = save(save([], [twice]), [twice]);
  expect(titles(saved)).toEqual(['Pier', 'Pier']);
  expect(shown(saved, [twice])).toHaveLength(2);
  // Somebody wrote about one of them while the file was closed.
  const { names } = resolveImportedStory(memory(saved), false, [twice]);
  expect(saved.map(({ id }) => names.ids.get(`mem:${id}`))).toEqual(twice.items.map(({ id }) => id));
});

/** As version 0.3.4 sent the places of a file: by their number in it, and with the date as it was written. */
const sentThen = ({ items }: { items: Item[] }): Row[] => items.map((item, i) => {
  const [event] = planExport({ ...memory([]), items: [item] }).media;
  return { id: `then-${i}`, ...event, sourceId: `companion-memory:trip_${i}`, startTime: '2026-04-03T17:00:00.000Z' };
});

it('changes the events that version 0.3.4 made, and never hides another place that has the same number there', () => {
  expect(save(sentThen(trip), [trip]).map(({ id }) => id)).toEqual(['then-0', 'then-1']);
  expect(titles(save(sentThen(trip), [longer]))).toEqual(['Lisbon', 'Porto', 'Sintra']);
  // On the same day at the same spot.
  const beside = opened('trip.kml', kml(place('Hotel in Lisbon', -9)));
  expect(shown(sentThen(trip), [beside])).toEqual(['Hotel in Lisbon (marker)', 'Lisbon (marker)', 'Sintra (marker)']);
  expect(titles(save(sentThen(trip), [beside]))).toEqual(['Hotel in Lisbon', 'Lisbon', 'Sintra']);
});

it('leaves an event of version 0.3.4 alone when it can be another hour at the same place', () => {
  const at = (...hours: number[]) => opened('trip.kml', kml(...hours.map((hour) => place('Hotel', -9).replace('T17', `T${hour}`))));
  const [then] = sentThen(at(12)).map((row) => ({ ...row, startTime: '2026-04-03T12:00:00.000Z' }));
  // It could be either of them.
  expect(shown([then!], [at(10, 18)])).toEqual(Array(3).fill('Hotel (marker)'));
  // This one has an event of its own.
  expect(shown([...save([], [at(18)]), then!], [at(18)])).toEqual(Array(2).fill('Hotel (marker)'));
  expect(shown([then!], [at(18)])).toEqual(['Hotel (marker)']);
});

it('takes the date from no event, where an older version of its file has none', () => {
  const [event] = save([], [trip]);
  const undated = opened('trip.kml', kml(place('Lisbon', -9).replace(/<TimeStamp>.*<.TimeStamp>/s, '')));
  expect(save([event!], [undated]).find(({ id }) => id === event!.id)).toEqual(event);
});

it('changes the events of a story with it, and those of no other story that has the same ids', () => {
  const told = (title: string, lat: number, more: object = {}) => opened('trip.json', JSON.stringify({
    schema: 'companion.atlas/story@1', id: 'trip', title, scenes: [
      { id: 'scene-1', title: `${title} 1`, time: '2026-05-01T10:00:00Z', camera: { location: { lat, lon: -8 } }, ...more },
      { id: 'scene-2', title: `${title} 2`, time: '2026-05-02T10:00:00Z', camera: { location: { lat, lon: -8.1 } } }],
  }));
  const porto = save([], [told('Porto', 41)]);
  expect(titles(porto)).toEqual(['Porto 1', 'Porto 2']);
  for (const change of [{ title: 'The river' }, { time: '2026-05-03T10:00:00Z' }, { camera: { location: { lat: 41, lon: -8.2 } } }]) {
    const changed = save(porto, [told('Porto', 41, change)]);
    expect(changed.map(({ id }) => id)).toEqual(porto.map(({ id }) => id));
  }
  const both = save(porto, [told('Faro', 37)]);
  expect(titles(both)).toEqual(['Faro 1', 'Faro 2', 'Porto 1', 'Porto 2']);
  const faro = save(both, [told('Faro', 37, { title: 'The beach' })]);
  expect(titles(faro)).toEqual(['Faro 2', 'Porto 1', 'Porto 2', 'The beach']);
});

it('changes the event that version 0.3.4 made of a place in a story, for one version of that story', () => {
  const cafe = (title: string, day = 4) => opened('map.json', JSON.stringify({ ...map.story, scenes: [], media: [],
    items: [{ id: 'cafe-1', type: 'marker', title, position: { lat: 37.81, lon: -122.41 }, time: { at: `2026-04-0${day}T19:00:00Z` } }] }));
  const then = save([], [cafe('Harbor cafe')]).map((row) => ({ ...row, sourceId: 'companion-memory:cafe-1' }));
  const changed = save(then, [cafe('The old harbor cafe')]);
  expect(changed).toMatchObject([{ id: then[0]!.id, title: 'The old harbor cafe' }]);
  // Two versions of the story are open.
  expect(titles(save(then, [cafe('The old harbor cafe'), cafe('Harbor cafe', 5)]))).toEqual(['Harbor cafe', 'The old harbor cafe']);
  // Another day, and then two others.
  expect(save(then, [cafe('Harbor cafe', 5)])).toMatchObject([{ id: then[0]!.id, startTime: '2026-04-05T19:00:00.000Z' }]);
  expect(save(then, [cafe('Harbor cafe', 5), cafe('Harbor cafe', 6)]).map(({ startTime }) => startTime)).toEqual(['2026-04-05T19:00:00.000Z', '2026-04-06T19:00:00.000Z']);
});

/** What each event says. */
const texts = (from: Row[]) => from.map(({ title, description }) => `${title}: ${description}`);
const bare = (name: string, lon: number, text = '', lat = 38) => `<Placemark><name>${name}</name>
  <description>${text}</description><Point><coordinates>${lon},${lat}</coordinates></Point></Placemark>`;

it('changes the one event of a place, whichever of its texts somebody has changed', () => {
  const hotel = (text: string) => opened('trip.kml', kml(bare('Hotel', -9, text), place('Lisbon', -9)));
  const saved = save([], [hotel('Booking 4711.')]);
  for (const text of ['Booking 4711, paid.', '']) expect(save(saved, [hotel(text)]).map(({ id }) => id)).toEqual(saved.map(({ id }) => id));
  expect(save(save([], [hotel('')]), [hotel('Paid.')])).toHaveLength(2);
  // In their Memory.
  const corrected = saved.map((row) => ({ ...row, description: 'They lost our booking.' }));
  expect(save(corrected, [hotel('Booking 4711.')])).toHaveLength(2);
  expect(shown(corrected, [hotel('Booking 4711.')])).toEqual(['Hotel (marker)', 'Lisbon (marker)']);
});

it('leaves to each of two places its own event, when the other one is gone from the file', () => {
  const pier = (...said: string[]) => opened('twice.kml', kml(...said.map((text) => bare('Pier', -9, text))));
  const saved = save([], [pier('First.', 'Second.')]);
  expect(texts(saved)).toEqual(['Pier: First.', 'Pier: Second.']);
  for (const left of ['First.', 'Second.']) expect(texts(save(saved, [pier(left)]))).toEqual(texts(saved));
  // The second one has other words by now.
  const now = [pier('First.', 'Second, in the rain.')];
  expect(texts(save(saved, now))).toEqual(['Pier: First.', 'Pier: Second, in the rain.']);
  expect(shown(saved, now)).toEqual(['Pier (marker)', 'Pier (marker)']);
});

it('shows a place once, however many events its Memory has of it', () => {
  const [file, renamed] = ['trip.kml', 'holiday.kml'].map((name) => opened(name, kml(bare('Hotel', -9, 'Booking 4711.'))));
  const events = [file!, renamed!].flatMap((one, i) => save([], [one]).map((row) => ({ ...row, id: `event-${i}` })));
  expect(events).toHaveLength(2);
  expect(shown(events, [file!])).toEqual(['Hotel (marker)']);
});

it('never changes what another file saved, whose place looks the same', () => {
  const hotel = opened('trip.kml', kml(bare('Hotel Avenida', -9.14, 'Booking 4711, room 12.')));
  const named = opened('hotels.kml', kml(bare('Hotel Avenida', -9.14)));
  expect(texts(save(save([], [hotel]), [named]))).toEqual(['Hotel Avenida: Booking 4711, room 12.', 'Hotel Avenida: undefined']);
  // With the same text it is the same place.
  const same = opened('hotels.kml', kml(bare('Hotel Avenida', -9.14, 'Booking 4711, room 12.')));
  expect(save(save([], [hotel]), [same])).toHaveLength(1);

  const run = (name: string, points: number) => opened(name, `<gpx version="1.1" creator="t"><trk><name>Run</name><trkseg>${
    Array.from({ length: points }, (_, i) => `<trkpt lat="${37 + i / 100}" lon="-122.5"><time>2026-04-03T17:0${i}:00Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
  const paths = (from: Row[]) => from.map((row) => ((row as { metadata?: { item?: { path?: object[] } } }).metadata?.item?.path ?? []).length);
  expect(paths(save(save([], [run('run.gpx', 9)]), [run('short.gpx', 3)]))).toEqual([9, 3]);
  // The same file has a longer one by now.
  expect(paths(save(save([], [run('run.gpx', 3)]), [run('run.gpx', 9)]))).toEqual([9]);

  const album = (id: string, url: string, time?: string) => opened(`${id}.json`, JSON.stringify({
    schema: 'companion.atlas/story@1', id, title: id, scenes: [], items: [
      { id: 'p1', type: 'photo', title: 'Pier', position: { lat: 38, lon: -9 }, ...(time && { time }), media: { url } }],
  }));
  for (const time of [undefined, '2026-04-04T18:00:00Z']) {
    const [ours, theirs] = [album('ours', 'https://a.example/1.jpg', time), album('theirs', 'https://a.example/2.jpg', time)];
    const both = save(save([], [ours]), [theirs]);
    expect(both.map(({ sourceId }) => sourceId)).toEqual([expect.stringMatching(/^place:\w+\/ours\/p1$/), expect.stringMatching(/^place:\w+\/theirs\/p1$/)]);
    expect(shown(both, [ours, theirs])).toEqual(['Pier (photo)', 'Pier (photo)']);
  }
});

/** Version 0.3.4 numbers the places of every map that it exports, and calls every such map the same. */
const exported = (title: string, lat: number, text: string, day = '2019-05-01') => opened(`${title}.json`, JSON.stringify({
  schema: 'companion.atlas/story@1', id: 'local-imports', title: 'My map', scenes: [], items: [
    { id: 'trip_0', type: 'marker', title, description: text, position: { lat, lon: -9 }, time: { at: `${day}T10:00:00Z` } }],
}));

it('leaves the event of a waypoint to it, and not to the recording that begins there, once somebody has written about it', () => {
  const start = (text: string) => opened('walk.gpx', `<gpx version="1.1" creator="t">
    <wpt lat="38" lon="-9"><time>2026-04-03T17:00:00Z</time><name>Start</name>${text && `<desc>${text}</desc>`}</wpt>
    <trk><name>Start</name><trkseg>${[0, 1].map((i) => `<trkpt lat="38.${i}" lon="-9"><time>2026-04-03T17:0${i}:00Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
  const saved = save([], [start('')]);
  const what = (from: Row[]) => from.map(({ id, description, metadata }) => `${id} ${metadata!.item.type}: ${description}`).sort();
  expect(what(saved)).toEqual(['e0 marker: undefined', 'e1 track: undefined']);
  for (const from of orders(saved)) expect(what(save(from, [start('Here we met.')]))).toEqual(['e0 marker: Here we met.', 'e1 track: undefined']);
});

it('never changes what another story saved under the same ids, also when the map has not loaded that', () => {
  const [majestic, harbor] = [exported('Cafe Majestic', 41, 'With Ana.'), exported('Harbor cafe', 37, 'Too hot.', '2020-06-01')];
  const saved = save([], [majestic]);
  // The map has only the newest memories of a Memory.
  const both = save(saved, [harbor], []);
  expect(texts(both)).toEqual(['Cafe Majestic: With Ana.', 'Harbor cafe: Too hot.']);
  for (const loaded of [both, []]) for (const file of [majestic, harbor])
    expect(save(both, [file], loaded).map(({ id, title, description }) => [id, title, description])).toEqual(both.map(({ id, title, description }) => [id, title, description]));
});

it('neither hides nor changes another meal at the same table, once it has an event of its own', () => {
  const [lunch, dinner] = [exported('Lunch', 41, ''), exported('Dinner', 41, '')];
  const both = save(save([], [lunch]), [dinner], []);
  for (const rows of [both, [...both].reverse()]) {
    expect(shown(rows, [dinner])).toEqual(['Dinner (marker)', 'Lunch (marker)']);
    expect(titles(save(rows, [dinner]))).toEqual(['Dinner', 'Lunch']);
  }
  // Until then it is another version of the same map.
  expect(titles(save(save([], [lunch]), [dinner]))).toEqual(['Dinner']);
});

it('has both of two versions of a story whose place differs only in its text, and each keeps its event', () => {
  const [one, two] = [exported('Pier', 41, 'Fog.'), exported('Pier', 41, 'No fog.')];
  const both = save([], [one, two]);
  expect(texts(both)).toEqual(['Pier: Fog.', 'Pier: No fog.']);
  expect(save(both, [one, two])).toEqual(both);
  for (const file of [one, two]) expect(texts(save(both, [file]))).toEqual(texts(both));
  // The second one has other words by now.
  expect(texts(save(both, [one, exported('Pier', 41, 'Sun.')]))).toEqual(['Pier: Fog.', 'Pier: Sun.']);
});

it('has what is the same in two open files once, however often they are saved', () => {
  const pier = exported('Pier', 41, 'Fog.');
  const longer = opened('longer.json', JSON.stringify({ ...pier.story, items: [...pier.story!.items!, { ...exported('Beach', 41, '').story!.items![0]!, id: 'trip_1' }] }));
  // Another story has the same place, and one is what somebody exported of a map file.
  const best = opened('best.json', JSON.stringify({ ...pier.story, id: 'best', title: 'The best of it' }));
  const copy = opened('copy.json', JSON.stringify({ ...resolveImportedStory(memory([]), true, [trip], true).baseStory, id: 'copy' }));
  for (const [first, second, all] of [[pier, longer, ['Beach', 'Pier']], [pier, best, ['Pier']], [trip, copy, ['Lisbon', 'Sintra']]] as const) {
    for (const open of [[first, second], [second, first]]) for (const from of [[], save([], [first])]) {
      const saved = save(from, open);
      expect(titles(saved)).toEqual(all);
      expect(save(saved, open)).toEqual(saved);
      expect(shown(saved, open)).toEqual(shown(saved, []));
    }
  }
});

it('changes the event of a story whose place got another name, spot or date, when the older one is loaded', () => {
  const saved = save([], [exported('Pier', 41, 'Fog.')]);
  const now = [exported('Old pier', 41, 'Fog.'), exported('Pier', 41.5, 'Fog.'), exported('Pier', 41, 'Fog.', '2019-05-02')];
  for (const file of now) expect(save(saved, [file]).map(({ id }) => id)).toEqual(saved.map(({ id }) => id));
  // Two things about it are different.
  expect(save(saved, [exported('Old pier', 41.5, 'Fog.')])).toHaveLength(2);
});

it('has a place and a photo on the map once that got another name in their story', () => {
  const pier = (title: string) => opened('pier.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'pier', title: 'Pier', scenes: [], items: [
    { id: 'p1', type: 'marker', title, position: { lat: 41, lon: -9 }, time: { at: '2026-04-04T19:00:00Z' } },
    { id: 'p2', type: 'photo', title: `${title} at dusk`, position: { lat: 41, lon: -9 }, time: { at: '2026-04-04T20:00:00Z' }, media: { url: 'https://atlas.example/p.jpg' } }] }));
  const saved = save([], [pier('Pier')]);
  expect(shown(saved, [pier('Old pier')])).toEqual(['Old pier (marker)', 'Old pier at dusk (photo)']);
  expect(save(saved, [pier('Old pier')]).map(({ id }) => id)).toEqual(saved.map(({ id }) => id));
});

it('gives a place the event that has its id, whatever else goes by the same name in its story', () => {
  const [lunch, dinner] = [exported('Lunch', 41, ''), exported('Dinner', 41, '')];
  const [first, second] = [save([], [lunch])[0]!, { ...save([], [dinner])[0]!, id: 'e1' }];
  const ids = (from: Row[], file: ReturnType<typeof opened>) => save(from, [file]).map(({ id, title }) => `${id} ${title}`).sort();
  // Version 0.3.4 made one of them.
  const then = (event: Row): Row => ({ ...event, sourceId: 'companion-memory:trip_0' });
  for (const from of [...orders([then(first), second]), ...orders([first, then(second)])]) {
    expect(ids(from, dinner)).toEqual(['e0 Lunch', 'e1 Dinner']);
    expect(shown(from, [dinner])).toEqual(['Dinner (marker)', 'Lunch (marker)']);
  }
  // By now, each of them has the number that the other one had.
  const both = opened('both.json', JSON.stringify({ ...dinner.story, items: [dinner.story!.items![0]!, { ...lunch.story!.items![0]!, id: 'trip_1' }] }));
  for (const from of orders([then(first), { ...second, sourceId: 'companion-memory:trip_1' }])) expect(ids(from, both)).toEqual(['e0 Lunch', 'e1 Dinner']);
  // In their Memory, somebody gave this one another place and date.
  const moved = { ...second, startTime: '2020-08-01T10:00:00.000Z', locationCoordinates: { type: 'Point', coordinates: [2, 48] } };
  for (const from of orders([first, moved])) expect(ids(from, dinner)).toEqual(['e0 Lunch', 'e1 Dinner']);
  // Or the name of the other one.
  for (const from of orders([first, { ...second, title: 'Lunch' }])) expect(save(from, [both]).map(({ id }) => id).sort()).toEqual(['e0', 'e1']);
});

it('has two versions of a photo on the map once each, after they were saved from two files', () => {
  const photo = (text: string) => opened('pier.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'pier', title: 'Pier', scenes: [], items: [
    { id: 'p1', type: 'photo', title: 'Pier', description: text, position: { lat: 41, lon: -9 }, time: { at: '2026-04-04T19:00:00Z' }, media: { url: 'https://atlas.example/p.jpg' } }] }));
  const two = [photo('Fog.'), photo('No fog.')];
  const saved = save([], two);
  expect(texts(saved)).toEqual(['Pier: Fog.', 'Pier: No fog.']);
  for (const rows of orders(saved)) {
    expect(shown(rows, two)).toEqual(['Pier (photo)', 'Pier (photo)']);
    expect(texts(save(rows, two)).sort()).toEqual(texts(saved));
  }
});

it('takes a place for another one where two maps without dates have the same name', () => {
  const town = (lat: number, text: string, title: string | undefined = 'Hotel') => opened('Untitled map.json', JSON.stringify({
    schema: 'companion.atlas/story@1', id: 'untitled', title: 'Untitled map', scenes: [], items: [
      { id: 'a', type: 'marker', title, description: text, position: { lat, lon: -9 } }],
  }));
  const lisbon = save([], [town(38, 'Lisbon.')]);
  expect(texts(save(lisbon, [town(41, 'Porto.')]))).toEqual(['Hotel: Lisbon.', 'Hotel: Porto.']);
  // Somebody moved it a little.
  expect(texts(save(lisbon, [town(38.001, 'Around the corner.')]))).toEqual(['Hotel: Around the corner.']);
  // Points without a name can be anything, however close they are.
  expect(save(save([], [town(38, 'Oak.', '')]), [town(38.001, 'Elm.', '')])).toHaveLength(2);
});

it('changes the events that version 0.3.4 made of places without a date, and none of another file', () => {
  const then = (file: ReturnType<typeof opened>, as: string): Row[] => file.items.map((item, i) => {
    const [event] = planExport({ ...memory([]), items: [item] }).media;
    // It gave a place without a date the day on which the map begins.
    const startTime = event!.eventType === 'atlas-place' ? '2026-03-01T10:00:00.000Z' : event!.startTime;
    return { id: `then-${i}`, ...event, eventType: 'atlas-media', sourceId: `companion-memory:${as}_${i}`, startTime };
  });
  const [lisbon, hotel, porto] = [place('Lisbon', -9), bare('Hotel', -9.2, 'Room 12.'), bare('Porto', -8.6)];
  const first = opened('trip.kml', kml(lisbon, hotel));
  const saved = then(first, 'trip');
  expect(save(saved, [first]).map(({ id }) => id)).toEqual(['then-0', 'then-1']);
  // By then the file has grown at its top.
  expect(save(saved, [opened('trip.kml', kml(porto, lisbon, hotel))]).map(({ id }) => id)).toEqual(['then-0', 'then-1', 'e2']);
  // The file itself calls it something.
  const called = opened('trip.kml', kml(hotel.replace('<Placemark>', '<Placemark id="our-hotel">')));
  const [event] = then(called, 'trip');
  expect(save([{ ...event!, sourceId: 'companion-memory:our-hotel' }], [called]).map(({ id }) => id)).toEqual(['then-0']);
  // A dated event of another file is not that place.
  const dated = then(opened('trip.kml', kml(place('Hotel', -9.2))), 'trip');
  expect(save(dated, [opened('hotels.kml', kml(bare('Hotel', -9.2)))])).toHaveLength(2);
  // Nor is a place of a story that has the same number.
  const [other] = then(opened('trip.kml', kml(bare('Hotel', -9.2, 'Theirs.'))), 'trip');
  expect(texts(save([{ ...other!, eventType: 'atlas-place', sourceId: 'a-story-of-ours-:trip_0' }], [opened('trip.kml', kml(bare('Hotel', -9.2, 'Ours.')))]))).toEqual(['Hotel: Theirs.', 'Hotel: Ours.']);
  // An app that writes a file with one name for each day.
  const home = (day: number) => opened('doc.kml', kml(place('Home', -9, day)));
  expect(save(then(home(3), 'doc'), [home(4)])).toHaveLength(2);
});

it('changes the event of a time without a zone that version 0.3.4 sent, which Memory read as UTC, also when the file has another name', () => {
  const pier = (name: string, text: string) => opened(name, kml(`<Placemark><name>Pier</name><description>${text}</description>
    <TimeStamp><when>2026-04-03T10:00:00</when></TimeStamp><Point><coordinates>-122.5,37.8</coordinates></Point></Placemark>`));
  const [event] = save([], [pier('trip.kml', 'Fog.')]);
  expect(event!.startTime).toBe('2026-04-03T17:00:00.000Z');
  const then = [{ ...event!, eventType: 'atlas-media', sourceId: 'companion-memory:trip_0', startTime: '2026-04-03T10:00:00.000Z' }];
  expect(save(then, [pier('trip.kml', 'No fog.')])).toHaveLength(1);
  expect(save(then, [pier('holiday.kml', 'Fog.')])).toHaveLength(1);
  // It can be another day at the same pier.
  expect(save(then, [pier('holiday.kml', 'No fog.')])).toHaveLength(2);
  expect(save([{ ...then[0]!, startTime: '2026-04-01T10:00:00.000Z' }], [pier('trip.kml', 'Fog.')])).toHaveLength(2);
});

it('tells two events of version 0.3.4 from one place without a date apart by their texts', () => {
  const file = opened('home.kml', kml(...['Moved in.', 'Moved out.'].map((text) => bare('Home', -9, text))));
  const saved = save([], [file]);
  // It gave them the time at which the map began.
  const then = saved.map((row, i) => ({ ...row, eventType: 'atlas-media', sourceId: `companion-memory:home_${i}`, startTime: '2026-04-03T08:00:00.000Z' }));
  const what = ({ id, description }: Row) => `${id} ${description}`;
  for (const rows of orders(then)) expect(save(rows, [file]).map(what).sort()).toEqual(saved.map(what).sort());
});

it('changes the event of a place without a name that version 0.3.4 made, which Memory named after its surroundings', () => {
  const points = (description?: string) => opened('points.geojson', JSON.stringify({ type: 'FeatureCollection', features: [-9.14, -9.15].map((lon) => (
    { type: 'Feature', properties: { time: '2026-04-04T19:00:00Z', description }, geometry: { type: 'Point', coordinates: [lon, 38.71] } })) }));
  const file = points();
  const then = save([], [file]).map((row, i) => ({ ...row, sourceId: `companion-memory:points_${i}`, locationName: 'Lisbon, Portugal' }));
  expect(then.map(({ title }) => title)).toEqual([undefined, undefined]);
  expect(save(then, [file]).map(({ id }) => id)).toEqual(then.map(({ id }) => id));
  expect(shown(then, [file])).toHaveLength(2);
  // A place that has this name is another one, and so is one in another file, or one with other words.
  expect(save(then.map((row) => ({ ...row, title: 'Rossio' })), [file])).toHaveLength(4);
  expect(save(then.map((row) => ({ ...row, description: 'Where Ana and I met.' })), [file])).toHaveLength(4);
  expect(save(then, [points('Parking.')])).toHaveLength(4);
  expect(save(then.map((row) => ({ ...row, sourceId: row.sourceId!.replace('points', 'trees') })), [file])).toHaveLength(4);
  // That version sent the text as it was in the file, with the marks of its formatting.
  const met = '<b>Here</b> we met.<br>It rained.';
  expect(save(then.map((row) => ({ ...row, description: met })), [points(met)]).map(({ description }) => description))
    .toEqual(Array(2).fill('Here we met.\nIt rained.'));
  // This can be what somebody wrote, and stays as it is.
  expect(save(then.map((row) => ({ ...row, description: 'Fish &amp; chips' })), [points('Fish &amp; chips')]).map(({ description }) => description))
    .toEqual(Array(2).fill('Fish &amp; chips'));
  const html = (text: string) => opened('points.kml', `<kml><Document>${[-9.14, -9.15].map((lon) => `<Placemark><description><![CDATA[${text}]]></description>
    <TimeStamp><when>2026-04-04T19:00:00Z</when></TimeStamp><Point><coordinates>${lon},38.71</coordinates></Point></Placemark>`).join('')}</Document></kml>`);
  expect(save(then.map((row) => ({ ...row, description: 'Fish &amp; chips' })), [html('Fish &amp; chips')]).map(({ description }) => description))
    .toEqual(Array(2).fill('Fish & chips'));
});

it('changes the event of a note without a date that version 0.3.4 made, which has no title', () => {
  const note = (text: string, lat = 38) => opened('map.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'map', title: 'Map', scenes: [], items: [
    { id: 'n1', type: 'note', text, position: { lat, lon: -9 } }] }));
  const [event] = save([], [note('Meet here')]);
  const then = { ...event!, title: undefined, description: undefined, eventType: 'atlas-media', sourceId: 'companion-memory:n1', startTime: '2026-03-01T10:00:00.000Z' };
  expect(shown([then], [note('Meet here')])).toEqual(['undefined (note)']);
  expect(save([then], [note('Meet here')]).map(({ id }) => id)).toEqual([event!.id]);
  // Another map has a note with that id somewhere else.
  expect(save([then], [note('Meet there', 41)])).toHaveLength(2);
});

it('knows a place beyond 180 degrees again, which Memory has on the other side of the line', () => {
  const reef = opened('reef.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'reef', title: 'Reef', scenes: [], items: [
    { id: 'r1', type: 'marker', title: 'Reef', position: { lat: -17, lon: 181.5 } }] }));
  expect(reef.error).toBeUndefined();
  const [event] = save([], [reef]);
  expect(event!.locationCoordinates).toEqual({ type: 'Point', coordinates: [-178.5, -17] });
  expect(shown([event!], [reef])).toEqual(['Reef (marker)']);
  expect(save([event!], [reef])).toHaveLength(1);
});

it('lists a saved place without a date among the memories, as its file does, and leaves what somebody drew where it is', () => {
  const listed = (story: Story) => deriveModel(story).memories.map(({ title, undated }) => `${title}${undated ? ' (no date)' : ''}`).sort();
  // The name of the file is what a drawing is called.
  const cafes = opened('draw-route.kml', kml(bare('Bakery', -9), place('Lisbon', -9.1)));
  const drawn = opened('drawn.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 'drawn', title: 'Drawn', scenes: [], items: [
    { id: 'draw-marker-3f9a2c01', type: 'marker', title: 'Our tree', position: { lat: 38, lon: -9.3 }, source: { kind: 'manual' } }] }));
  const saved = save([woods], [cafes, drawn]);
  expect(saved).toHaveLength(4);
  const names = ['Bakery (no date)', 'Lisbon', 'Muir Woods'];
  expect(listed(resolveImportedStory(memory([woods]), false, [cafes]).baseStory!)).toEqual(names);
  expect(listed(memory(saved))).toEqual(names);
  // Older ones have a number, and are in the map of that time or in a story.
  for (const sourceId of ['companion-memory:draw-marker-1', 'place:1x2y3z/drawn/draw-marker-1'])
    expect(listed(memory(saved.map((row) => row.title === 'Our tree' ? { ...row, sourceId } : row)))).toEqual(names);
});

it('shows a stop of another story beside the one that "Import from Memory" brought, also when both have one id', () => {
  const told = (title: string, lat: number) => opened(`${title}.json`, JSON.stringify({
    schema: 'companion.atlas/story@1', id: title, title, scenes: [{ id: 'one', title, time: '2026-05-01T10:00:00Z', camera: { location: { lat, lon: -8 } } }],
  }));
  const { importedItems } = resolveImportedStory(memory([]), false, [told('Porto', 41)]);
  expect(importedItems.map(({ id }) => id)).toEqual(['stop-one']);
  const over = (file: ReturnType<typeof opened>) => {
    const { baseStory } = resolveImportedStory({ ...memory([]), items: importedItems }, false, [file]);
    return baseStory!.items!.map(({ title }) => title).sort();
  };
  expect(over(told('Faro', 37))).toEqual(['Faro', 'Porto']);
  expect(over(told('Porto', 41))).toEqual(['Porto']);
});

it('says which event each thing from a file has, which stays when the file grows', () => {
  const saved = save([], [trip]);
  const events = (file: ReturnType<typeof opened>) => new Map(
    resolveImportedStory(memory(saved), false, [file]).importedItems.map(({ title, source }) => [title, source?.sourceId]));
  expect(events(trip)).toEqual(new Map(saved.map(({ title, sourceId }) => [title, sourceId])));
  expect(events(longer).get('Sintra')).toBe(events(trip).get('Sintra'));
});

it('knows a place of a file again that "Import from Memory" brought', () => {
  const { importedItems } = resolveImportedStory(memory([]), false, [trip]);
  const { names } = resolveImportedStory({ ...memory([]), items: [...importedItems] }, false, [trip]);
  expect(trip.items.map(({ id }) => names.of.get(id)?.loose)).toEqual(['trip.kml/0', 'trip.kml/1']);
});

it('has one event for a drawing, whatever somebody changes about it, and one for each place that says nothing about itself', () => {
  const told = (id: string, item: object) => opened('trip.json', JSON.stringify({
    schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [], items: [{ id, type: 'marker', ...item }],
  }));
  const tree = (title: string, lat: number) => told('draw-marker-3f9a2c01', { title, position: { lat, lon: -9 }, source: { kind: 'manual' } });
  const saved = save([], [tree('Our tree', 38)]);
  expect(shown(saved, [tree('The oak', 38)])).toEqual(['The oak (marker)']);
  expect(titles(save(saved, [tree('The oak', 39)]))).toEqual(['The oak']);
  const spot = (lat: number) => told('spot', { position: { lat, lon: -9 } });
  expect(save(save([], [spot(38)]), [spot(39)])).toHaveLength(2);
});
