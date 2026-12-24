import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
// Imported by name so the test also proves `fast-xml-parser` resolves from this
// package — the importer is useless if the dependency isn't actually installed.
import { XMLParser } from 'fast-xml-parser';
import {
  KmzUnsupportedError,
  cssToKmlColor,
  kmlColorToCss,
  kmlToItems,
  kmlToStory,
  loadStory,
  storyToKml,
  storyToCzml,
  timelineBounds,
  validateStory,
} from '../src/index.js';
import type { Item, Story, TimeSpec } from '../src/index.js';

const kmlSource = readFileSync(new URL('./fixtures/lisbon-tour.kml', import.meta.url), 'utf8');

const byId = (items: Item[], id: string): Item => {
  const found = items.find((i) => i.id === id);
  if (!found) throw new Error(`no item ${id} in ${items.map((i) => i.id).join(', ')}`);
  return found;
};

describe('fast-xml-parser', () => {
  it('resolves and parses from this package', () => {
    const parsed = new XMLParser().parse('<a><b>1</b></a>') as { a: { b: string | number } };
    expect(parsed.a.b).toBe(1);
  });
});

describe('KML colours are aabbggrr', () => {
  it('reverses the RGB triple rather than reading it as CSS', () => {
    // The failure this guards: `ff0000ff` read as CSS is blue; it is red.
    expect(kmlColorToCss('ff0000ff')).toEqual({ color: '#ff0000', opacity: 1 });
    expect(kmlColorToCss('ffff0000')).toEqual({ color: '#0000ff', opacity: 1 });
    expect(kmlColorToCss('8000ff00').color).toBe('#00ff00');
    expect(kmlColorToCss('8000ff00').opacity).toBeCloseTo(0.502, 3);
    expect(kmlColorToCss('nonsense')).toEqual({});
    expect(kmlColorToCss(undefined)).toEqual({});
  });

  it('round-trips back out through cssToKmlColor', () => {
    expect(cssToKmlColor('#ff0000')).toBe('ff0000ff');
    expect(cssToKmlColor('#0000ff')).toBe('ffff0000');
    expect(cssToKmlColor('#00ff00', 0)).toBe('0000ff00');
    // Shorthand and hash-less forms both come out of real GeoJSON/KML.
    expect(cssToKmlColor('3c9')).toBe('ff99cc33');
    expect(cssToKmlColor(undefined)).toBeUndefined();
  });
});

describe('kmlToItems', () => {
  const items = kmlToItems(kmlSource);

  it('reads Placemark geometry, including a MultiGeometry as one item per part', () => {
    expect(items.map((i) => `${i.id}:${i.type}`)).toEqual([
      'pm_praca:marker',
      'pm_tram:line',
      'pm_castelo:polygon',
      'pm_multi:marker',
      'pm_multi-1:line',
      'pm_multi-2:polygon',
      'pm_walk:track',
      'pm_escape:marker',
    ]);
  });

  it('maps TimeStamp and TimeSpan onto the item time field', () => {
    expect(byId(items, 'pm_praca').time).toEqual({ at: '2026-05-09T18:20:00Z' });
    expect(byId(items, 'pm_tram').time).toEqual({
      start: '2026-05-09T19:00:00Z',
      end: '2026-05-09T19:40:00Z',
    });
    // A MultiGeometry's parts all inherit the Placemark's single time.
    expect(byId(items, 'pm_multi-2').time).toEqual({
      start: '2026-05-10T09:00:00Z',
      end: '2026-05-10T13:00:00Z',
    });
  });

  it('follows a StyleMap to its `normal` style and converts the colour', () => {
    const tram = byId(items, 'pm_tram') as Extract<Item, { type: 'line' }>;
    // pm_tram → #routeStyle (StyleMap) → #redLine → ff0000ff, width 5.
    expect(tram.color).toBe('#ff0000');
    expect(tram.width).toBe(5);
    expect((byId(items, 'pm_praca') as Extract<Item, { type: 'marker' }>).color).toBe('#0000ff');
  });

  it('reads a Polygon outer ring plus innerBoundaryIs holes, unclosed', () => {
    const castelo = byId(items, 'pm_castelo') as Extract<Item, { type: 'polygon' }>;
    expect(castelo.positions).toHaveLength(4);
    expect(castelo.holes).toHaveLength(1);
    expect(castelo.holes![0]).toHaveLength(4);
    expect(castelo.fillColor).toBe('#00ff00');
    expect(castelo.fillOpacity).toBeCloseTo(0.502, 3);
    expect(castelo.outlineColor).toBe('#104010');
    expect(castelo.outlineWidth).toBe(2);
  });

  it('turns PolyStyle <fill>0</fill> into fillOpacity 0', () => {
    expect((byId(items, 'pm_multi-2') as Extract<Item, { type: 'polygon' }>).fillOpacity).toBe(0);
  });

  it('reads gx:Track as a time-sampled `track`, not a flat line', () => {
    const walk = byId(items, 'pm_walk') as Extract<Item, { type: 'track' }>;
    expect(walk.type).toBe('track');
    expect(walk.path).toHaveLength(3);
    // gx:coord is SPACE separated `lon lat alt` — unlike <coordinates>.
    expect(walk.path[0]).toEqual({ lon: -9.2058, lat: 38.6916, height: 8, time: '2026-05-10T09:05:00Z' });
    expect(walk.path[2]!.time).toBe('2026-05-10T09:35:00Z');
  });

  it('records Folder nesting as tags', () => {
    expect(byId(items, 'pm_praca').tags).toEqual(['Day 1']);
    expect(byId(items, 'pm_castelo').tags).toEqual(['Day 1', 'Viewpoints']);
    expect(byId(items, 'pm_walk').tags).toEqual(['Day 2']);
    expect(kmlToItems(kmlSource, { foldersAsTags: false }).every((i) => !i.tags)).toBe(true);
  });

  it('decodes named and numeric XML entities in text', () => {
    expect(byId(items, 'pm_escape').title).toBe('Café & Bar <Nicola>');
  });

  it('reads a recording with pauses as a track for every part', () => {
    const part = (hour: string, lon: number): string =>
      `<gx:Track><when>2026-05-10T${hour}:00:00Z</when><when>2026-05-10T${hour}:10:00Z</when>` +
      `<gx:coord>${lon} 38.7 0</gx:coord><gx:coord>${lon + 0.01} 38.7 0</gx:coord></gx:Track>`;
    const recording = kmlToItems(`<kml xmlns:gx="http://www.google.com/kml/ext/2.2"><Document>
      <Placemark id="rec"><name>Walk</name><gx:MultiTrack><gx:interpolate>1</gx:interpolate>${part('09', -9.2)}${part('12', -9.1)}</gx:MultiTrack></Placemark>
      <Placemark><name>Lunch</name><Point><coordinates>-9.15,38.7</coordinates></Point></Placemark>
    </Document></kml>`);

    expect(recording.map((i) => `${i.id}:${i.type}:${i.title}`)).toEqual(['rec:track:Walk', 'rec-1:track:Walk', 'kml_1:marker:Lunch']);
    expect(recording.slice(0, 2).map((i) => (i as Extract<Item, { type: 'track' }>).path.map((s) => s.time))).toEqual([
      ['2026-05-10T09:00:00Z', '2026-05-10T09:10:00Z'],
      ['2026-05-10T12:00:00Z', '2026-05-10T12:10:00Z'],
    ]);
  });

  it('opens a file whose places all have the same id', () => {
    const place = '<Placemark id="x"><Point><coordinates>1,2</coordinates></Point></Placemark>';
    const ids = kmlToItems(`<kml><Document>${place.repeat(20_000)}</Document></kml>`).map((i) => i.id);
    expect(ids.slice(0, 3)).toEqual(['x', 'x__2', 'x__3']);
    expect(new Set(ids).size).toBe(20_000);
  });

  /** A line and an area with the styles that `head` and `own` give them. */
  const styled = (head: string, own: string) => kmlToItems(`<kml><Document>${head}<Placemark>${own}<MultiGeometry>
    <LineString><coordinates>1,2 3,4</coordinates></LineString>
    <Polygon><outerBoundaryIs><LinearRing><coordinates>1,2 3,4 5,6 1,2</coordinates></LinearRing></outerBoundaryIs></Polygon>
  </MultiGeometry></Placemark></Document></kml>`);

  it('reads the colors of a project from Google Earth on the web', () => {
    const items = styled(`
      <gx:CascadingStyle kml:id="__managed_style_1"><styleUrl>https://earth.google.com/balloon_components/base/1.0.26.0/card_template.kml#main</styleUrl>
        <Style><LineStyle><color>ff2dc0fb</color><width>4</width></LineStyle><PolyStyle><color>40ffffff</color></PolyStyle></Style></gx:CascadingStyle>
      <StyleMap id="__managed_style_0"><Pair><key>normal</key><styleUrl>#__managed_style_1</styleUrl></Pair></StyleMap>`,
    '<styleUrl>#__managed_style_0</styleUrl>');
    expect(items).toMatchObject([{ color: '#fbc02d', width: 4 }, { fillColor: '#ffffff', outlineColor: '#fbc02d', outlineWidth: 4 }]);
  });

  it('keeps the shared style where a place has a style of its own that says less', () => {
    const shared = '<Style id="s"><LineStyle><color>ff0000ff</color><width>3</width></LineStyle><PolyStyle><color>ff00ff00</color></PolyStyle></Style>';
    const own = '<styleUrl>#s</styleUrl><Style><LineStyle><width>8</width></LineStyle></Style>';
    expect(styled(shared, own)).toMatchObject([{ color: '#ff0000', width: 8 }, { fillColor: '#00ff00', outlineColor: '#ff0000', outlineWidth: 8 }]);
  });

  it('hides the outline of an area, by its style or by a color that cannot be seen, and no line that can', () => {
    expect(styled('', '<Style><LineStyle><color>ff0000ff</color><width>3</width></LineStyle><PolyStyle><outline>0</outline></PolyStyle></Style>'))
      .toMatchObject([{ width: 3 }, { outlineWidth: 0 }]);
    const hidden = '<LineStyle><color>00ffffff</color><width>3</width></LineStyle>';
    expect(styled('', `<Style>${hidden}</Style>`)).toMatchObject([{ width: 0 }, { outlineWidth: 0 }]);
    // A place that says more than the style that it shares is drawn as it says.
    expect(styled(`<Style id="s">${hidden}</Style>`, '<styleUrl>#s</styleUrl><Style><LineStyle><color>ff0000ff</color></LineStyle></Style>'))
      .toMatchObject([{ color: '#ff0000', width: 3 }, { outlineColor: '#ff0000', outlineWidth: 3 }]);
  });

  it.each<[string, string, string, number]>([
    ['its own style says no', '', '<fill>0</fill>', 0],
    ['its own style says no in a word', '', '<fill>false</fill>', 0],
    ['the shared style says no', '<fill>0</fill>', '<color>80ff0000</color>', 0],
    ['its own style says yes after all', '<fill>0</fill>', '<fill>1</fill>', 0x80 / 255],
  ])('fills an area, or does not, where %s', (_, shared, own, fillOpacity) => {
    const [, area] = styled(`<Style id="s"><PolyStyle><color>80ff0000</color>${shared}</PolyStyle></Style>`,
      `<styleUrl>#s</styleUrl><Style><PolyStyle>${own}</PolyStyle></Style>`);
    expect(area).toMatchObject({ fillColor: '#0000ff', fillOpacity });
  });

  it('draws a ring that is no area as a line', () => {
    const items = kmlToItems('<kml><Placemark><LinearRing><coordinates>1,2 3,4 5,6 1,2</coordinates></LinearRing></Placemark></kml>');
    expect(items).toMatchObject([{ type: 'line', positions: [{ lon: 1 }, { lon: 3 }, { lon: 5 }, { lon: 1 }] }]);
  });

  it.each<[string, string, [number, number, number?][]]>([
    ['as Google Earth writes them', '\n\t\t179.8,-16.8,0 -179.9,-16.9,12.5 \n', [[179.8, -16.8, 0], [-179.9, -16.9, 12.5]]],
    ['with a space after each comma', '-122.08, 37.42, 0\n-122.09, 37.43, 0', [[-122.08, 37.42, 0], [-122.09, 37.43, 0]]],
    ['with a space before and after each comma', '10 , 20 , 5\n11 , 21 , 6', [[10, 20, 5], [11, 21, 6]]],
    ['with a comma between two places', '10,20, 11,21, 12,22', [[10, 20], [11, 21], [12, 22]]],
    ['with a comma after each place', '10,20,0, 11,21,0,', [[10, 20, 0], [11, 21, 0]]],
    ['with an empty height', '10,20, 11,21,', [[10, 20], [11, 21]]],
    ['with a comma before each place', '10,20 ,11,21 ,12,22', [[10, 20], [11, 21], [12, 22]]],
    ['that were a list in GeoJSON', '\n  10, 20,\n  11, 21,\n  12, 22\n', [[10, 20], [11, 21], [12, 22]]],
    ['that were a list with heights', '10, 20, 5,\n11, 21, 6,\n', [[10, 20, 5], [11, 21, 6]]],
    ['beyond the date line', '179,-17 181,-16.5', [[179, -17], [-179, -16.5]]],
    ['with some that are no places', '10,20 40 691607.9,5334760.4 abc,1 11,21,-32768', [[10, 20], [11, 21]]],
  ])('reads coordinates %s', (_, coordinates, places) => {
    const [line] = kmlToItems(`<kml><Placemark><LineString><coordinates>${coordinates}</coordinates></LineString></Placemark></kml>`);
    expect((line as Extract<Item, { type: 'line' }>).positions).toEqual(
      places.map(([lon, lat, height]) => (height === undefined ? { lat, lon } : { lat, lon, height })));
  });

  it('reads no date where a program knew none', () => {
    const items = kmlToItems(`<kml><Document>
      <Placemark><TimeStamp><when>0001-01-01T00:00:00Z</when></TimeStamp><Point><coordinates>8,47</coordinates></Point></Placemark>
      <Placemark><TimeSpan><begin>0001-01-01</begin><end>0079-08-24</end></TimeSpan><Point><coordinates>8,47</coordinates></Point></Placemark>
      <Placemark><TimeSpan><begin>1066</begin><end>9999-12-31</end></TimeSpan><Point><coordinates>8,47</coordinates></Point></Placemark>
    </Document></kml>`);
    expect(items.map((item) => item.time)).toEqual([undefined, { at: '0079-08-24' }, { start: '1066' }]);
  });

  it('draws a recording without a single time as a line', () => {
    const track = (when: string) => kmlToItems(`<kml><Placemark><name>Hike</name><gx:Track>
      <when>${when}</when><when>${when}</when><gx:coord>179.9 47 500</gx:coord><gx:coord>180.1 47.1 -99999999</gx:coord>
    </gx:Track></Placemark></kml>`);
    const positions = [{ lat: 47, lon: 179.9, height: 500 }, { lat: 47.1, lon: expect.closeTo(-179.9, 9) }];
    expect(track('0001-01-01T00:00:00Z')).toEqual([expect.objectContaining({ type: 'line', title: 'Hike', positions, clampToGround: true })]);
    expect(track('')).toEqual([expect.objectContaining({ type: 'line', positions })]);
    expect(track('2024-05-01T10:00:00Z')).toEqual([expect.objectContaining({ type: 'track' })]);
  });

  it('reads the letters of old programs', () => {
    const file = '<?xml version="1.0" encoding="windows-1252"?><kml><Placemark><name>São João</name><Point><coordinates>-8.6,41.1</coordinates></Point></Placemark></kml>';
    expect(kmlToItems(Buffer.from(file, 'latin1'))[0]!.title).toBe('São João');
  });

  it('says that a file is damaged when it is cut off or is not XML', () => {
    expect(() => kmlToItems('<kml><Document><Placemark><description><![CDATA[Tow')).toThrow(/damaged/);
    expect(() => kmlToItems('<kml><Placemark><description>height < 5 m</description></Placemark></kml>')).toThrow(/damaged/);
  });
});

describe('KML descriptions', () => {
  const read = (description: string): Item[] =>
    kmlToItems(`<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:kml="http://www.opengis.net/kml/2.2"><Document>
      <Placemark id="first">${description}<Point><coordinates>1,2</coordinates></Point></Placemark>
      <Placemark id="last"><description>End</description><Point><coordinates>3,4</coordinates></Point></Placemark>
    </Document></kml>`);

  it.each([
    ['a CDATA block', '<description><![CDATA[<b>Tower</b><br>Tom &amp; Jerry]]></description>'],
    ['escaped', '<description>&lt;b&gt;Tower&lt;/b&gt;&lt;br&gt;Tom &amp;amp; Jerry</description>'],
    ['both', '<description>&lt;b&gt;Tower<![CDATA[</b><br>]]>Tom &amp;amp; Jerry</description>'],
    ['with an attribute', '<description xml:lang="en"><![CDATA[Tower<br>Tom &amp; Jerry]]></description>'],
    ['with a prefix', '<kml:description><![CDATA[Tower<br>Tom &amp; Jerry]]></kml:description>'],
    ['not escaped at all', '<description><b>Tower</b><br>Tom &amp; Jerry</description>'],
    ['a CDATA block that is escaped too', '<description>&lt;![CDATA[&lt;b&gt;Tower&lt;/b&gt;&lt;br&gt;Tom &amp;amp; Jerry]]&gt;</description>'],
    ['escaped, with a comment', '<description><!-- 7 -->&lt;b&gt;Tower&lt;/b&gt;&lt;br&gt;Tom &amp;amp; Jerry</description>'],
  ])('are words, not HTML: %s', (_, description) => {
    const items = read(description);
    expect(items.map((i) => [i.id, i.description])).toEqual([['first', 'Tower\nTom & Jerry'], ['last', 'End']]);
  });

  it('decode what is escaped once, so that text about tags stays text', () => {
    expect(read('<description><![CDATA[&amp;lt;b&amp;gt;]]></description>')[0]!.description).toBe('&lt;b&gt;');
    expect(read('<description>&amp;lt;b&amp;gt; and &lt;3</description>')[0]!.description).toBe('&lt;b&gt; and <3');
    expect(read('<description><p>&lt;b&gt;</p></description>')[0]!.description).toBe('<b>');
  });

  it('are left out when nothing is left to read', () => {
    expect(read('<description><![CDATA[<img src="https://example.com/a.jpg"/>]]></description>')[0]!.description).toBeUndefined();
  });

  it('are words for the document too', () => {
    expect(kmlToStory('<kml><Document><description><![CDATA[Two days<br>on foot]]></description></Document></kml>').description)
      .toBe('Two days\non foot');
  });
});

describe('kmlToStory', () => {
  const story = kmlToStory(kmlSource);

  it('produces a validating story and derives the clock from the KML times', () => {
    expect(validateStory(story).valid).toBe(true);
    expect(story.title).toBe('Lisbon, two days');
    expect(story.timeline).toBeUndefined();
    expect(timelineBounds(story)).toEqual({
      start: '2026-05-09T18:20:00.000Z',
      stop: '2026-05-10T09:35:00.000Z',
    });
  });

  it('renders imported geometry through the CZML path', () => {
    const { czml } = storyToCzml(story);
    expect((czml.find((p) => p.id === 'pm_tram')?.polyline as { width: number }).width).toBe(5);
    expect(
      (czml.find((p) => p.id === 'pm_castelo')?.polygon as { holes: { cartographicDegrees: number[][] } }).holes
        .cartographicDegrees,
    ).toHaveLength(1);
    // The gx:Track became a real sampled position, same as an authored track.
    expect((czml.find((p) => p.id === 'pm_walk')?.position as { epoch: string }).epoch).toBe(
      '2026-05-10T09:05:00.000Z',
    );
  });
});

describe('KMZ', () => {
  it('rejects a zip archive by magic bytes, naming KMZ', () => {
    // "PK\x03\x04" + junk — the first four bytes of every .kmz.
    const kmz = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
    expect(() => kmlToItems(kmz)).toThrow(KmzUnsupportedError);
    expect(() => kmlToStory(kmz)).toThrow(/KMZ/);
    expect(() => kmlToStory(kmz)).toThrow(/doc\.kml/);
  });

  it('rejects it through the string path too (a mis-decoded archive)', () => {
    expect(() => kmlToItems('PK\x03\x04\x14\x00junk')).toThrow(KmzUnsupportedError);
  });

  it('still accepts ordinary KML text', () => {
    expect(() => kmlToItems(kmlSource)).not.toThrow();
  });
});

describe('storyToKml', () => {
  const story = kmlToStory(kmlSource);
  const out = storyToKml(story);

  it('emits a KML 2.2 document with the gx namespace and shared styles', () => {
    expect(out.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(out).toContain('xmlns="http://www.opengis.net/kml/2.2"');
    expect(out).toContain('xmlns:gx="http://www.google.com/kml/ext/2.2"');
    expect(out).toContain('<Style id="atlas-s0">');
    // Styles are referenced, never repeated inline per Placemark.
    expect(out).toContain('<styleUrl>#atlas-s0</styleUrl>');
  });

  it('escapes XML metacharacters in names and descriptions', () => {
    // The accent came in as `&#233;` and stays a real character (UTF-8 output);
    // only `&` and the angle brackets need entities.
    expect(out).toContain('<name>Café &amp; Bar &lt;Nicola&gt;</name>');
    expect(out).not.toContain('<Nicola>');
    expect(out).not.toContain('&amp;#233;');
  });

  it('emits gx:Track by default and a timed LineString on request', () => {
    expect(out).toContain('<gx:Track>');
    expect(out).toContain('<gx:coord>-9.2058 38.6916 8</gx:coord>');

    const flat = storyToKml(story, { trackAs: 'LineString' });
    expect(flat).not.toContain('<gx:Track>');
    expect(flat).toContain('<TimeSpan><begin>2026-05-10T09:05:00.000Z</begin><end>2026-05-10T09:35:00.000Z</end></TimeSpan>');
  });

  it('writes nothing for a time that is no date, and no tag that is in it', () => {
    const at = { lat: 1, lon: 2 };
    // Browsers ignore what is in brackets, so this is a date for them and for the schema.
    const none = '9999-12-31 (</when></TimeStamp><NetworkLink/><TimeStamp><when>)';
    const odd = loadStory({
      ...story,
      items: [
        { id: 'a', type: 'marker', position: at, time: none },
        { id: 'b', type: 'marker', position: at, time: { start: '2024-05-01', end: none } },
        { id: 'c', type: 'marker', position: at, time: { start: '0001-01-01T00:00:00Z', end: '2024-05-01' } },
        { id: 'd', type: 'track', path: [{ ...at, time: none }, { lat: 2, lon: 3, time: '2024-05-01T10:00:00.000Z' }] },
      ],
    });
    for (const trackAs of ['gx:Track', 'LineString'] as const) {
      const text = storyToKml(odd, { trackAs });
      expect(text).not.toMatch(/NetworkLink|9999|0001/);
      expect(kmlToItems(text).slice(0, 3).map((item) => item.time)).toEqual([undefined, { start: '2024-05-01' }, { at: '2024-05-01' }]);
    }
    // Each place of a recording stays beside its time.
    expect(storyToKml(odd)).toMatch(/<when>2024-05-01T10:00:00.000Z<\/when>\s*<when><\/when>\s*<gx:coord>3 2<\/gx:coord>\s*<gx:coord>2 1<\/gx:coord>/);
  });

  it('re-closes polygon rings that the model stores open', () => {
    const ring = /<outerBoundaryIs><LinearRing><coordinates>([^<]*)<\/coordinates>/.exec(out)?.[1] ?? '';
    const tuples = ring.split(' ');
    expect(tuples.length).toBeGreaterThan(3);
    expect(tuples[0]).toBe(tuples[tuples.length - 1]);
  });

  it('writes NCName-safe Placemark ids even when a story id contains `#`', () => {
    const odd: Story = {
      schema: 'companion.atlas/story@1',
      id: 's',
      title: 'T',
      items: [{ id: 'photo_7#derived', type: 'marker', position: { lat: 1, lon: 2 } }],
      scenes: [],
    };
    // `xsd:ID` forbids `#`, so a raw story id would produce invalid KML.
    expect(storyToKml(odd)).toContain('<Placemark id="photo_7_derived">');
  });

  it('exports Atlas `media` entities too, not just typed `items`', () => {
    const atlasish: Story = {
      schema: 'companion.atlas/story@1',
      id: 's',
      title: 'T',
      media: [
        {
          id: 'm1',
          kind: 'image',
          uri: 'https://example.com/a.jpg',
          caption: 'Harbour',
          capturedAt: '2026-01-01T00:00:00Z',
          location: { lat: 64.15, lon: -21.94 },
        },
      ],
      scenes: [],
    };
    const kml = storyToKml(atlasish);
    expect(kml).toContain('<Placemark id="m1">');
    expect(kml).toContain('<name>Harbour</name>');
    expect(kml).toContain('<TimeStamp><when>2026-01-01T00:00:00.000Z</when></TimeStamp>');
    expect(kml).toContain('https://example.com/a.jpg');
  });
});

describe('round trip: KML → Story → KML', () => {
  const first = kmlToStory(kmlSource);
  const exported = storyToKml(first);
  const second = kmlToStory(exported);

  it('preserves every item, its id and its type', () => {
    expect(second.items!.map((i) => `${i.id}:${i.type}`)).toEqual(first.items!.map((i) => `${i.id}:${i.type}`));
  });

  it('preserves geometry exactly', () => {
    const line = byId(second.items!, 'pm_tram') as Extract<Item, { type: 'line' }>;
    expect(line.positions).toEqual([
      { lat: 38.7077, lon: -9.1366 },
      { lat: 38.7108, lon: -9.1339 },
      { lat: 38.7118, lon: -9.1305 },
    ]);

    const poly = byId(second.items!, 'pm_castelo') as Extract<Item, { type: 'polygon' }>;
    const before = byId(first.items!, 'pm_castelo') as Extract<Item, { type: 'polygon' }>;
    expect(poly.positions).toEqual(before.positions);
    expect(poly.holes).toEqual(before.holes);

    const point = byId(second.items!, 'pm_praca') as Extract<Item, { type: 'marker' }>;
    expect(point.position).toEqual({ lat: 38.7077, lon: -9.1366, height: 12 });
  });

  it('preserves time, including every sample of a gx:Track', () => {
    // Instants and intervals compare by value, not by spelling: the exporter
    // normalises to full RFC-3339, so `…:00Z` comes back as `…:00.000Z`.
    const ms = (s: string): number => Date.parse(s);
    expect(ms((byId(second.items!, 'pm_praca').time as { at: string }).at)).toBe(ms('2026-05-09T18:20:00Z'));

    const span = byId(second.items!, 'pm_tram').time as { start: string; end: string };
    expect(ms(span.start)).toBe(ms('2026-05-09T19:00:00Z'));
    expect(ms(span.end)).toBe(ms('2026-05-09T19:40:00Z'));

    const walk = byId(second.items!, 'pm_walk') as Extract<Item, { type: 'track' }>;
    const before = byId(first.items!, 'pm_walk') as Extract<Item, { type: 'track' }>;
    expect(walk.path.map((s) => [s.lon, s.lat, s.height, ms(s.time)])).toEqual(
      before.path.map((s) => [s.lon, s.lat, s.height, ms(s.time)]),
    );

    // The derived clock window is the real proof: same journey, same span.
    expect(timelineBounds(second)).toEqual(timelineBounds(first));
  });

  it('preserves style through the aabbggrr conversion in both directions', () => {
    const line = byId(second.items!, 'pm_tram') as Extract<Item, { type: 'line' }>;
    expect(line.color).toBe('#ff0000');
    expect(line.width).toBe(5);

    const poly = byId(second.items!, 'pm_castelo') as Extract<Item, { type: 'polygon' }>;
    expect(poly.fillColor).toBe('#00ff00');
    expect(poly.fillOpacity).toBeCloseTo(0.502, 2);
    expect(poly.outlineColor).toBe('#104010');
    expect(poly.outlineWidth).toBe(2);

    // Outline-only survives as a value, not as a "missing" fill.
    expect((byId(second.items!, 'pm_multi-2') as Extract<Item, { type: 'polygon' }>).fillOpacity).toBe(0);

    // An area without any color has a white outline, also when its fill has a name again.
    const plain: Item[] = [{ id: 'area', type: 'polygon', positions: [{ lat: 0, lon: 0 }, { lat: 0, lon: 1 }, { lat: 1, lon: 1 }] }];
    expect(kmlToItems(storyToKml({ ...first, items: plain }))).toMatchObject([{ fillColor: '#39c0ff', outlineColor: '#ffffff' }]);
  });

  it.each<TimeSpec>([
    { at: '2024-05-01' }, { at: '2024-05' }, { at: '1066' }, { at: '0079-08-24' }, { at: '2024-05-01T10:00:00.000Z' },
    { at: '-000044-03-15' }, { at: '-000043-03-15T10:00:00.000Z' },
    { start: '2024-05-01', end: '2024-05-03' }, { start: '2024-05-01T10:00:00.000Z', end: '2024-05-01T11:00:00.000Z' },
    { start: '2024-05-01' },
  ])('gives the same time back, with no hour that nobody wrote: %j', (time) => {
    const items: Item[] = [{ id: 'pin', type: 'marker', position: { lat: 1, lon: 2 }, time }];
    expect(kmlToItems(storyToKml({ ...first, items }))[0]!.time).toEqual(time);
  });

  it('preserves shapes over the date line', () => {
    const items: Item[] = [
      { id: 'line', type: 'line', positions: [{ lat: -17, lon: 179 }, { lat: -16.5, lon: -179 }] },
      { id: 'area', type: 'polygon', positions: [{ lat: -17, lon: 179 }, { lat: -17, lon: -179 }, { lat: -16, lon: 180 }, { lat: -16, lon: -180 }] },
    ];
    const again = kmlToItems(storyToKml({ ...first, items })) as Extract<Item, { positions: unknown }>[];
    expect(again.map((item) => item.positions)).toEqual(items.map((item) => (item as Extract<Item, { positions: unknown }>).positions));
  });

  it('reaches a fixed point — a second lap changes nothing', () => {
    expect(storyToKml(second)).toBe(exported);
  });

  it.each([
    'a < b & c > d, Tom & Jerry <3',
    'Day 1: up\nDay 2: down\n\nBring "water"',
    '&lt;b&gt; is not <b>',
    'Mail <john@example.com>',
    '<b>bold</b>, a<br>b and ]]>',
  ])('gives the same words back: %j', (words) => {
    const at = { lat: 1, lon: 2 };
    const items: Item[] = [
      { id: 'pin', type: 'marker', position: at, description: words },
      { id: 'photo', type: 'photo', position: at, description: words, media: { url: 'https://example.com/a.jpg' } },
    ];
    const again = kmlToStory(storyToKml({ ...first, description: words, items }));
    expect(again.description).toBe(words);
    expect(again.items!.map((i) => i.description)).toEqual(items.map((i) => i.description));
  });

  it('writes words without HTML as they are, because Google Earth keeps their lines', () => {
    expect(storyToKml({ ...first, description: 'Tom & Jerry\nLine 2' })).toContain('<description>Tom &amp; Jerry\nLine 2</description>');
  });
});

/**
 * The balloon is the one place this exporter emits HTML rather than XML, and a
 * Story is untrusted input: the viewer loads any `?story=<url>`. Before these
 * tests the payload was concatenated raw and the only guard on the way out was
 * `cdata()`, which escapes `]]>` and nothing else — so a hostile description or
 * media URL travelled into the export and ran in whatever opened it. Google
 * Earth renders balloon HTML by design, so nothing downstream was going to
 * catch it.
 */
describe('storyToKml balloon injection', () => {
  const withItem = (item: Item): string =>
    storyToKml({ schema: 'companion.atlas/story@1', id: 's', title: 'T', items: [item], scenes: [] });

  const photo = (over: Partial<Extract<Item, { type: 'photo' }>>): Item =>
    ({
      id: 'p1',
      type: 'photo',
      position: { lat: 38.7, lon: -9.1 },
      media: { url: 'https://example.com/p.jpg' },
      ...over,
    }) as Item;

  it('escapes markup in a caption instead of letting it become markup', () => {
    const out = withItem(photo({ description: '<img src=x onerror=alert(1)>' }));
    expect(out).toContain('<p>&lt;img src=x onerror=alert(1)&gt;</p>');
    // The literal tag must not survive anywhere — CDATA would have carried it
    // through verbatim, and the balloon renderer would have executed it.
    expect(out).not.toContain('<img src=x');
    expect(out).not.toContain('onerror=alert(1)>');
  });

  it('escapes a quote in a title that would otherwise break out of an attribute', () => {
    // `alt` is an attribute context: a bare `"` closes it and everything after
    // becomes new attributes, which is how `onerror=` gets onto the tag.
    const out = withItem(photo({ title: 'Bar " onerror="alert(1)' }));
    expect(out).toContain('alt="Bar &quot; onerror=&quot;alert(1)"');
    expect(out).not.toContain('onerror="alert(1)"');
    // The plain `<name>` path escaped correctly all along; assert it stays that way.
    expect(out).toContain('<name>Bar &quot; onerror=&quot;alert(1)</name>');
  });

  it('drops a javascript: image source rather than escaping it into place', () => {
    // Escaping does nothing here: there is no metacharacter in the payload.
    const out = withItem(photo({ media: { url: 'javascript:alert(1)' }, description: 'caption' }));
    expect(out).not.toContain('<img');
    expect(out).not.toContain('javascript:');
    // Dropping the image must not drop the placemark or its caption.
    expect(out).toContain('<Placemark id="p1">');
    expect(out).toContain('<p>caption</p>');
  });

  it('sees through whitespace and control characters smuggled into the scheme', () => {
    // Browsers strip these while resolving a URL, so `/^javascript:/` on the
    // raw string is not a check — it is a false sense of one.
    for (const url of ['java\tscript:alert(1)', 'java\nscript:alert(1)', ' javascript:alert(1)', 'JaVaScRiPt:alert(1)']) {
      const out = withItem(photo({ media: { url } }));
      expect(out).not.toContain('<img');
      expect(out.toLowerCase()).not.toContain('script:alert');
    }
  });

  it('refuses data: and vbscript: sources too', () => {
    // `data:` is refused even for an image: an SVG data URL is a document that
    // carries script the moment anything renders it as one.
    const dataUrl = 'data:image/svg+xml,<svg onload="alert(1)"/>';
    const out = withItem(photo({ media: { url: dataUrl } }));
    expect(out).not.toContain('<img');
    expect(out).not.toContain('data:image/svg');
    expect(withItem(photo({ media: { url: 'vbscript:msgbox(1)' } }))).not.toContain('<img');
  });

  it('neutralises a javascript: video link but still says where the media claimed to be', () => {
    const out = withItem({
      id: 'v1',
      type: 'video',
      position: { lat: 38.7, lon: -9.1 },
      media: { url: 'javascript:alert(1)', posterUrl: 'https://example.com/poster.jpg' },
    } as Item);
    // No anchor at all — a defanged `href` is still an `href`.
    expect(out).not.toContain('<a href');
    expect(out).toContain('<p>javascript:alert(1)</p>');
    // The poster is a legitimate https URL and still renders.
    expect(out).toContain('<img src="https://example.com/poster.jpg"');
  });

  it('still renders a legitimate https balloon — the fix is not "delete the feature"', () => {
    const out = withItem(
      photo({
        title: 'Harbour',
        description: 'Harbour at dusk',
        media: { url: 'https://example.com/full.jpg', thumbnailUrl: 'https://example.com/thumb.jpg' },
      }),
    );
    // The thumbnail wins over the full image, as before.
    expect(out).toContain('<img src="https://example.com/thumb.jpg" alt="Harbour" style="max-width:320px"/>');
    expect(out).toContain('<p>Harbour at dusk</p>');

    const video = withItem({
      id: 'v2',
      type: 'video',
      position: { lat: 1, lon: 2 },
      media: { url: 'https://example.com/clip.mp4' },
    } as Item);
    expect(video).toContain('<p><a href="https://example.com/clip.mp4">https://example.com/clip.mp4</a></p>');
  });

  it('keeps the document well-formed XML however hostile the payload', () => {
    // The other half of the guarantee: escaping must not be defeated by a
    // payload that closes the CDATA section early.
    const out = withItem(photo({ title: ']]><script>alert(1)</script>', description: 'a ]]> b & c' }));
    expect(out).not.toContain('<script>');
    expect(() => new XMLParser().parse(out)).not.toThrow();
  });
});
