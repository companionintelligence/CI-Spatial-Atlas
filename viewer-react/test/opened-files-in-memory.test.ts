/** Files that are open over a Memory which has their places already: after an export, and after a visit to VR. */
import { memoryToStory, storyEntities, type Story } from '@companion-atlas/story';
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
  scenes: [{ id: 's1', title: 'Lookout', time: '2026-04-05T17:00:00Z', camera: { location: { lat: 37.7, lon: -122.3 }, pitch: -40, range: 2600 } }],
  items: [{ id: 'cafe-1', type: 'marker', title: 'Harbor cafe', position: { lat: 37.81, lon: -122.41 }, time: { at: '2026-04-04T19:00:00Z' } }],
  media: [{ id: 'pier', kind: 'image', uri: 'https://atlas.example/pier.jpg', caption: 'Pier', capturedAt: '2026-04-04T20:00:00Z', location: { lat: 37.8, lon: -122.4 } }],
}));
const files = [trail, walk, map];

interface Row { id: string; title?: string; startTime?: string; locationCoordinates?: object }
const memory = (rows: Row[]): Story => memoryToStory({ search: { edges: rows.map((row) => ({ node: {
  __typename: 'EventType', eventType: 'event', sourceSystem: 'phone', sharingLevel: 'private', participantEntityIds: [], metadata: {}, ...row,
} })) } } as never);
const woods: Row = { id: 'e0', title: 'Muir Woods', startTime: '2026-04-05T19:00:00Z', locationCoordinates: { type: 'Point', coordinates: [-122.58, 37.89] } };
/** What the Memory has once the whole map went there. */
const rows: Row[] = [woods, ...planExport(resolveImportedStory(memory([woods]), false, files).baseStory!).media.map((event, i) => ({ id: `e${i + 1}`, ...event }) as Row)];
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
});
