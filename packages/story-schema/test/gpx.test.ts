import { describe, expect, it } from 'vitest';
import { gpxToItems, gpxToStory, storyToCzml, storyToKml, timelineBounds, validateStory } from '../src/index.js';

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Atlas test" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Home &amp; away</name><desc>A personal journey</desc></metadata>
  <wpt lat="37.7749" lon="-122.4194"><ele>12.5</ele><time>2026-05-09T09:00:00Z</time><name>Start</name></wpt>
  <wpt lat="-91" lon="20"><name>Invalid latitude</name></wpt>
  <rte><name>Scenic road</name><rtept lat="37.8" lon="-122.4"><ele>0</ele></rtept><rtept lat="37.9" lon="-122.3"><ele>-4</ele></rtept></rte>
  <trk><name>Morning walk</name>
    <trkseg>
      <trkpt lat="37.7749" lon="-122.4194"><ele>12.5</ele><time>2026-05-09T10:00:00Z</time></trkpt>
      <trkpt lat="37.7750" lon="-122.4200"><ele>13</ele><time>2026-05-09T10:05:00+00:00</time></trkpt>
    </trkseg>
    <trkseg>
      <trkpt lat="37.77" lon="-122.43"><time>2026-05-09T11:00:00Z</time></trkpt>
      <trkpt lat="37.78" lon="-122.44"><time>2026-02-30T11:05:00Z</time></trkpt>
    </trkseg>
  </trk>
</gpx>`;

describe('gpxToItems', () => {
  it('imports waypoints, routes and individual track segments without inventing times', () => {
    const items = gpxToItems(GPX, { idPrefix: 'journey' });
    expect(items.map((item) => `${item.id}:${item.type}`)).toEqual([
      'journey_wpt_0:marker',
      'journey_rte_0:line',
      'journey_trk_0_seg_0:track',
      'journey_trk_0_seg_1:line',
    ]);
    expect(items[0]).toMatchObject({
      title: 'Start', placeName: 'Start', source: { kind: 'import' },
      position: { lat: 37.7749, lon: -122.4194, height: 12.5 },
      time: { at: '2026-05-09T09:00:00.000Z' },
    });
    expect(items[1]).toMatchObject({ source: { kind: 'import' }, positions: [
      { lat: 37.8, lon: -122.4, height: 0 },
      { lat: 37.9, lon: -122.3, height: -4 },
    ] });
    expect(items[2]).toMatchObject({
      title: 'Morning walk · segment 1',
      source: { kind: 'import' },
      path: [
        { lat: 37.7749, lon: -122.4194, height: 12.5, time: '2026-05-09T10:00:00.000Z' },
        { lat: 37.775, lon: -122.42, height: 13, time: '2026-05-09T10:05:00.000Z' },
      ],
    });
    expect(items[3]).toMatchObject({ title: 'Morning walk · segment 2', source: { kind: 'import' }, positions: [
      { lat: 37.77, lon: -122.43 }, { lat: 37.78, lon: -122.44 },
    ] });
  });

  it('rejects invalid coordinates and impossible dates while retaining valid geometry', () => {
    const xml = `<gpx><wpt lat="NaN" lon="10"/><wpt lat="0" lon="5000"/><wpt lat="" lon="10"/>
      <wpt lat="0" lon="0"><time>2026-13-01T00:00:00Z</time></wpt>
      <rte><rtept lat="1" lon="2"/><rtept lat="bogus" lon="3"/><rtept lat="4" lon="5"/></rte>
    </gpx>`;
    const items = gpxToItems(xml);
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ type: 'marker', position: { lat: 0, lon: 0 } });
    expect(items[0]!.time).toBeUndefined();
    expect(items[1]).toMatchObject({ type: 'line', positions: [{ lat: 1, lon: 2 }, { lat: 4, lon: 5 }] });
  });

  it('puts a longitude of more than 180 degrees where it is, and reads no height or date that is none', () => {
    const items = gpxToItems(`<gpx>
      <wpt lat="21.3" lon="202.14"><ele>1.0E25</ele><time>0001-01-01T00:00:00Z</time></wpt>
      <trk><trkseg>
        <trkpt lat="1" lon="179"><ele>-32768</ele><time>0001-01-01T00:00:00Z</time></trkpt>
        <trkpt lat="2" lon="181"><ele>20</ele><time>2026-02-30T00:00:00Z</time></trkpt>
      </trkseg></trk>
    </gpx>`);
    expect(items[0]).toMatchObject({ type: 'marker', position: { lat: 21.3, lon: expect.closeTo(-157.86, 9) } });
    expect(items[0]!.time).toBeUndefined();
    expect(items[1]).toMatchObject({ type: 'line', positions: [{ lat: 1, lon: 179 }, { lat: 2, lon: -179, height: 20 }] });
    expect(JSON.stringify(items)).not.toMatch(/e\+25|32768/);
  });

  it('reads times without a zone, which are in UTC', () => {
    const items = gpxToItems(`<gpx><trk><trkseg>
      <trkpt lat="1" lon="2"><time>2023-05-01T10:00:00</time></trkpt>
      <trkpt lat="1" lon="3"><time>2023-05-01T10:00:05.5</time></trkpt>
    </trkseg></trk></gpx>`);
    expect(items).toMatchObject([{ type: 'track', path: [{ time: '2023-05-01T10:00:00.000Z' }, { time: '2023-05-01T10:00:05.500Z' }] }]);
  });

  it('reads the letters of old GPS programs', () => {
    const file = `<?xml version="1.0" encoding="ISO-8859-1"?><gpx><wpt lat="48" lon="11"><name>München</name></wpt></gpx>`;
    expect(gpxToItems(Buffer.from(file, 'latin1'))[0]!.title).toBe('München');
  });

  it('shows the words of a description that is HTML, and leaves other text alone', () => {
    const items = gpxToItems(`<gpx>
      <wpt lat="1" lon="2"><desc>&lt;b&gt;Tower&lt;/b&gt;&lt;br&gt;Tom &amp;amp; Jerry</desc></wpt>
      <wpt lat="1" lon="2"><desc><![CDATA[<img src="https://example.com/a.jpg">]]></desc><cmt>a &lt; b</cmt></wpt>
    </gpx>`);
    expect(items.map((item) => item.description)).toEqual(['Tower\nTom & Jerry', 'a < b']);
  });

  it('rejects a wrong root, malformed XML and custom entity declarations', () => {
    expect(() => gpxToItems('<kml/>')).toThrow(/missing <gpx> root/);
    expect(() => gpxToItems('<gpx><wpt></gpx>')).toThrow(/Not valid GPX XML/);
    expect(() => gpxToItems('<!DOCTYPE gpx [<!ENTITY x "data">]><gpx/>')).toThrow(/DTD/);
  });
});

describe('gpxToStory', () => {
  it('validates, drives the timeline and survives KML export', () => {
    const story = gpxToStory(GPX);
    expect(story.title).toBe('Home & away');
    expect(story.description).toBe('A personal journey');
    expect(validateStory(story).valid).toBe(true);
    expect(timelineBounds(story)).toEqual({
      start: '2026-05-09T09:00:00.000Z', stop: '2026-05-09T10:05:00.000Z',
    });
    const { czml } = storyToCzml(story);
    expect(czml.some((packet) => packet.id === 'gpx_trk_0_seg_0' && packet.position)).toBe(true);
    expect(storyToKml(story)).toContain('<gx:Track>');
  });
});
