/** Files that are open over a Memory which has their places already: after an export, and after a visit to VR. */
import { memoryToStory, storyEntities, type Item, type Story } from '@companion-atlas/story';
import { expect, it } from 'vitest';
import { fileKey, importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { planExport } from '../src/memory/export.js';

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

interface Row { id: string; sourceId?: string; title?: string; startTime?: string; locationCoordinates?: object }
const memory = (rows: Row[]): Story => memoryToStory({ search: { edges: rows.map((row) => ({ node: {
  __typename: 'EventType', eventType: 'event', sourceSystem: 'phone', sharingLevel: 'private', participantEntityIds: [], metadata: {}, ...row,
} })) } } as never);
const woods: Row = { id: 'e0', title: 'Muir Woods', startTime: '2026-04-05T19:00:00Z', locationCoordinates: { type: 'Point', coordinates: [-122.58, 37.89] } };
/** What the Memory has once the whole map went there. It has one event for each `sourceId`. */
function save(before: Row[], open = files): Row[] {
  const after = new Map(before.map((row) => [row.sourceId ?? row.id, row]));
  for (const event of planExport(resolveImportedStory(memory(before), false, open).baseStory!).media)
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
