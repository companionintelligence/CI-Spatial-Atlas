/**
 * The interop decision table, tested without a DOM.
 *
 * The point of these is the *sniffing* — extensions lie, and every one of these
 * cases is something a real user drops on the globe. The importers themselves
 * are covered in `packages/story-schema/test/{kml,geojson}.test.ts`; here we
 * only prove we route to the right one and never throw at the UI.
 */
import { describe, expect, it } from 'vitest';
import { detectFormat } from '../src/interop/detectFormat.js';
import { importFiles, importText, safeIdPrefix } from '../src/interop/importFile.js';
import { resolveImportedStory, withImported, summarise } from '../src/interop/useImported.js';
import { fileStem } from '../src/interop/exportFile.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { storyToCzml, storyToKml, type Item, type Story } from '@companion-atlas/story';

const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Trip</name>
  <Placemark><name>Harbour</name><Point><coordinates>-21.94,64.15,0</coordinates></Point></Placemark>
  <Placemark><name>Ridge</name><LineString><coordinates>-21.9,64.1 -21.8,64.2</coordinates></LineString></Placemark>
</Document></kml>`;

const GEOJSON = JSON.stringify({
  type: 'FeatureCollection',
  features: [
    { type: 'Feature', properties: { title: 'Camp' }, geometry: { type: 'Point', coordinates: [-21.94, 64.15] } },
    {
      type: 'Feature',
      properties: { name: 'Zone', fill: '#ff0000' },
      geometry: { type: 'Polygon', coordinates: [[[-22, 64], [-21, 64], [-21, 65], [-22, 64]]] },
    },
  ],
});

const GPX = `<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1">
  <wpt lat="37.7" lon="-122.4"><name>Home</name></wpt>
  <trk><trkseg><trkpt lat="37.7" lon="-122.4"><time>2026-05-09T10:00:00Z</time></trkpt>
    <trkpt lat="37.8" lon="-122.5"><time>2026-05-09T10:05:00Z</time></trkpt></trkseg></trk>
</gpx>`;

describe('detectFormat', () => {
  it('reads KML from its root element, not its extension', () => {
    expect(detectFormat('trip.txt', KML)).toBe('kml');
    expect(detectFormat('trip.kml', KML)).toBe('kml');
    expect(detectFormat('trip.kml', '<?xml version="1.0"?><ns0:kml xmlns:ns0="http://www.opengis.net/kml/2.2">')).toBe('kml');
  });

  it('reads GPX by its root element even when the extension is misleading', () => {
    expect(detectFormat('route.txt', GPX)).toBe('gpx');
    expect(detectFormat('route.gpx', GPX)).toBe('gpx');
  });

  it('reads GeoJSON from its type member even when saved as .json', () => {
    expect(detectFormat('places.json', GEOJSON)).toBe('geojson');
    expect(detectFormat('places.geojson', GEOJSON)).toBe('geojson');
  });

  it('separates an Atlas story from a FeatureCollection', () => {
    const story = '{"schema":"companion.atlas/story@1","id":"s1","title":"T","scenes":[]}';
    expect(detectFormat('thing.json', story)).toBe('story');
  });

  it('catches a KMZ by its zip magic even when named .kml', () => {
    const zipHead = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    expect(detectFormat('tour.kml', 'PK\x03\x04garbage', zipHead)).toBe('kmz');
  });

  it('does not claim arbitrary XML is KML', () => {
    expect(detectFormat('data.xml', '<?xml version="1.0"?><rss><channel/></rss>')).toBe('unknown');
  });
});

describe('importText', () => {
  it('imports KML placemarks as canonical items', () => {
    const r = importText('trip.kml', KML);
    expect(r.error).toBeUndefined();
    expect(r.format).toBe('kml');
    expect(r.items.map((i) => i.type).sort()).toEqual(['line', 'marker']);
  });

  it('imports GeoJSON including polygons', () => {
    const r = importText('places.geojson', GEOJSON);
    expect(r.error).toBeUndefined();
    expect(r.items.map((i) => i.type).sort()).toEqual(['marker', 'polygon']);
  });

  it('imports GPX as canonical marker and sampled track items', () => {
    const result = importText('my-route.gpx', GPX);
    expect(result.error).toBeUndefined();
    expect(result.format).toBe('gpx');
    expect(result.items.map((item) => item.type)).toEqual(['marker', 'track']);
    expect(result.items[1]?.id).toMatch(/^my-route_trk_0_seg_0-\w+$/);
  });

  it('returns malformed JSON as a value, never a throw', () => {
    const r = importText('broken.geojson', '{"type":"FeatureCollection", oops}');
    expect(r.items).toEqual([]);
    expect(r.error).toBeTruthy();
  });

  it.each([['day-one.kml', 'day-two.kml'], ['京都.kml', '大阪.kml']])('gives %s and %s their own ids so two imports cannot collide', (first, second) => {
    const a = importText(first, KML);
    const b = importText(second, KML);
    const overlap = a.items.filter((x) => b.items.some((y) => y.id === x.id));
    expect(overlap).toEqual([]);
  });

  it('says that a story is from a newer Atlas, and that other JSON is no map', () => {
    const story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', items: [], scenes: [] };
    expect(importText('trip.json', JSON.stringify({ ...story, schema: 'companion.atlas/story@2' })))
      .toMatchObject({ items: [], error: expect.stringContaining('from a newer version of Atlas') });
    // Also where the version comes after more than Atlas reads to tell what a file is.
    expect(importText('trip.json', JSON.stringify({ note: 'x'.repeat(5000), ...story, schema: 'companion.atlas/story@12' })).error)
      .toContain('newer version');
    for (const text of ['{}', '[]', '{"name":"atlas","version":"1.0.0","type":"module"}', '{"schema":"else"}']) {
      expect([text, importText('package.json', text).error]).toEqual([text, expect.stringContaining('Not a KML')]);
    }
    expect(importText('trip.json', JSON.stringify(story)).error).toBeUndefined();
    expect(importText('empty.geojson', '{"type":"FeatureCollection","features":[]}').error).toBeUndefined();
  });

  it('says so of a web page that has the name of a map file, and opens a map without places', () => {
    const page = '<!DOCTYPE html><html lang="en"><body><p>Sign in to see this Document.</p><a href="/signin?to=/trip.kml">Sign in</a><kml-viewer></kml-viewer></body></html>';
    for (const text of [page, 'AccessDenied', '']) {
      for (const name of ['trip.kml', 'trip.kmz', 'trip.gpx']) expect([text, importText(name, text).error]).toEqual([text, expect.stringContaining('Not a KML')]);
    }
    for (const [name, text] of [
      ['trip.kml', '<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Soon</name></Document></kml>'],
      ['trip.kml', '<my-kml.2:kml xmlns:my-kml.2="http://www.opengis.net/kml/2.2"/>'], ['trip.kml', '<Document><Folder/></Document>'],
      ['trip.kml', `<!-- ${'Made by hand. '.repeat(400)}--><kml xmlns="http://www.opengis.net/kml/2.2"/>`],
      ['trip.gpx', '<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"/>'],
    ] as const) {
      const file = importText(name, text);
      expect([text, file.format, file.items, file.error]).toEqual([text, name.slice(5), [], undefined]);
    }
  });

  it('names what is not on the globe in a story, as with latitude and longitude swapped', () => {
    const story = (more: object) => importText('trip.json', JSON.stringify({ schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [], ...more })).error;
    const market = { id: 'a', type: 'marker', title: 'Fish market' };
    expect(story({ items: [{ ...market, position: { lat: 139.7, lon: 35.7 } }] })).toMatch(/^“Fish market” is not on the globe: latitude 139.7, longitude 35.7\./);
    expect(story({ items: [{ id: 'way', type: 'line', positions: [{ lat: 1, lon: 2 }, { lat: 100, lon: 2 }] }] })).toContain('“way” is not on the globe');
    expect(story({ media: [{ id: 'm', kind: 'image', uri: 'https://example.test/a.jpg', caption: 'Harbor', location: { lat: 1, lon: 5000 } }] })).toContain('longitude 5000');
    for (const camera of [{ lat: 140, lon: 10, height: 900 }, { location: { lat: 140, lon: 10 } }]) {
      expect(story({ scenes: [{ id: 's1', title: 'Arrival', camera }] })).toContain('“Arrival” is not on the globe');
    }
    // One more turn around the Earth is still a place.
    expect(story({ items: [{ ...market, position: { lat: 35.7, lon: 139.7 - 360 } }], scenes: [{ id: 's1' }] })).toBeUndefined();
  });

  it('gives a file opened again the ids it had', () => {
    expect(importText('trip.kml', KML)).toEqual(importText('trip.kml', KML));
  });
});

describe('importFiles', () => {
  const gpx = (encoding: string) => `<?xml version="1.0" encoding="${encoding}"?><gpx><wpt lat="48.1" lon="11.6"><name>Café München</name></wpt></gpx>`;
  const kml = `<?xml version='1.0' encoding='windows-1252'?>
<kml><Placemark><name>Café München</name><Point><coordinates>11.6,48.1</coordinates></Point></Placemark></kml>`;
  const geojson = '{"type":"Feature","properties":{"name":"Café München"},"geometry":{"type":"Point","coordinates":[11.6,48.1]}}';

  it.each<[string, Buffer]>([
    ['iso-8859-1.gpx', Buffer.from(gpx('ISO-8859-1'), 'latin1')],
    ['utf-16.gpx', Buffer.from(`\ufeff${gpx('UTF-16')}`, 'utf16le')],
    ['windows-1252.kml', Buffer.from(kml, 'latin1')],
    ['not-named.geojson', Buffer.from(geojson, 'latin1')],
    ['utf-8.geojson', Buffer.from(`\ufeff${geojson}`)],
  ])('reads the letters of %s', async (name, bytes) => {
    const { files: [file] } = await importFiles([new File([new Uint8Array(bytes)], name)]);
    expect([file!.error, file!.items.map((item) => item.title)]).toEqual([undefined, ['Café München']]);
    // The text is what stays on the device, and what is read at the next start.
    expect(importText(name, file!.text!)).toEqual({ ...file, text: undefined });
  });

  it('says what to do with a file that is not in degrees, and opens the others', async () => {
    const metres = GEOJSON.replace(/-2[12](\.\d+)?,6[45](\.\d+)?/g, '691607.9,5334760.4');
    const { files, items } = await importFiles([new File([metres], 'utm.geojson'), new File([KML], 'trip.kml')]);
    expect(files.map((file) => file.error)).toEqual([expect.stringMatching(/WGS 84/), undefined]);
    expect(items).toHaveLength(2);
  });
});

describe('files on the map', () => {
  const sample = { schema: 'companion.atlas/story@1', id: 'atlas-sample', title: 'Sample', items: [], scenes: [] } as unknown as Story;
  const gpx = (title: string) => GPX.replace('<trk>', `<trk><name>${title}</name>`);
  const kml = (title: string) => `<kml><Document><Placemark id="1"><name>${title}</name><Point><coordinates>10,50</coordinates></Point></Placemark></Document></kml>`;
  const geojson = (title: string) => JSON.stringify({
    type: 'Feature', id: 'stop', properties: { name: title }, geometry: { type: 'Point', coordinates: [10, 50] },
  });

  it.each([
    ['2026-12-20.gpx', '2026-12-21.gpx', gpx],
    ['京都.gpx', '大阪.gpx', gpx],
    ['Прага.gpx', 'Вена.gpx', gpx],
    ['Morning_Run.gpx', 'Morning_Run.gpx', gpx],
    ['day-one.kml', 'day-two.kml', kml],
    ['stops.geojson', 'stops.geojson', geojson],
  ])('shows %s and %s, here and in the export', (first, second, write) => {
    const files = [importText(first, write('first')), importText(second, write('second'))];
    const { baseStory } = resolveImportedStory(sample, true, files);
    const titles = (all: (string | undefined)[]) => all.filter((title) => title === 'first' || title === 'second');
    expect(titles(baseStory!.items!.map((item) => item.title))).toEqual(['first', 'second']);
    const placemarks = [...storyToKml(baseStory!).matchAll(/<Placemark id="([^"]*)">\s*<name>([^<]*)</g)];
    expect(titles(placemarks.map(([, , title]) => title))).toEqual(['first', 'second']);
    for (const [, id] of placemarks) expect(id).toMatch(/^[A-Za-z_][A-Za-z0-9._-]*$/);
  });

  it('shows a track of 36 hours, a point for each second', () => {
    const start = Date.parse('2026-05-01T06:00:00Z');
    const points = Array.from({ length: 130_000 }, (_, i) =>
      `<trkpt lat="46" lon="8"><time>${new Date(start + i * 1000).toISOString()}</time></trkpt>`);
    const file = importText('tour.gpx', `<gpx><trk><trkseg>${points.join('')}</trkseg></trk></gpx>`);
    const { baseStory } = resolveImportedStory(sample, true, [file]);
    expect(() => deriveModel(baseStory!)).not.toThrow();
    expect(storyToCzml(baseStory!).czml.map((packet) => packet.id)).toContain(file.items[0]!.id);
  }, 60_000);
});

describe('safeIdPrefix', () => {
  it('produces NCName-safe prefixes, because these ids go back out as xsd:ID', () => {
    expect(safeIdPrefix('2019 trip (final).kml')).toMatch(/^[A-Za-z_][A-Za-z0-9._-]*$/);
    expect(safeIdPrefix('...kml')).toBe('import');
    expect(safeIdPrefix('123.kml')).toBe('import');
  });
});

describe('withImported', () => {
  const story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [] } as unknown as Story;
  const item = (id: string): Item =>
    ({ id, type: 'marker', position: { lat: 1, lon: 2 } }) as Item;

  it('returns the same object when there is nothing to merge', () => {
    expect(withImported(story, [])).toBe(story);
  });

  it('appends imported items to the story', () => {
    const merged = withImported(story, [item('a'), item('b')]);
    expect(merged?.items?.map((i) => i.id)).toEqual(['a', 'b']);
  });

  it('lets the later copy win when the same file is imported twice', () => {
    const withOne = withImported(story, [item('dup')]) as Story;
    const twice = withImported(withOne, [item('dup')]);
    expect(twice?.items?.filter((i) => i.id === 'dup')).toHaveLength(1);
  });
});

describe('summarise', () => {
  it('counts features and names failures', () => {
    expect(
      summarise([
        { fileName: 'a.kml', format: 'kml', items: [{ id: '1' } as Item, { id: '2' } as Item] },
        { fileName: 'b.kml', format: 'kml', items: [], error: 'nope' },
      ]),
    ).toBe('2 features from 1 file · 1 failed');
  });

  it('says so when a valid file simply had nothing in it', () => {
    expect(summarise([{ fileName: 'empty.geojson', format: 'geojson', items: [] }])).toMatch(/nothing locatable/);
  });
});

describe('fileStem', () => {
  it('makes a filesystem-safe name and never an empty one', () => {
    expect(fileStem('Reykjavík: Day One!', 'x')).toBe('reykjavik-day-one');
    expect(fileStem('Market → Harbor · May 1–3, 2024', 'x')).toBe('market-harbor-may-1-3-2024');
    expect(fileStem('東京の旅 — がんばれ', 'x')).toBe('東京の旅-がんばれ');
    expect(fileStem(' ../../etc/passwd ', 'x')).toBe('etcpasswd');
    expect(fileStem(`${'a'.repeat(59)} b`, 'x')).toBe('a'.repeat(59));
    expect(fileStem('///', 'atlas-story')).toBe('atlas-story');
    expect(fileStem(undefined, 'atlas-story')).toBe('atlas-story');
  });
});
