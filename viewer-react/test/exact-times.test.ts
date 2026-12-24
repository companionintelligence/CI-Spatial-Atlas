/**
 * A time that a file or an assistant wrote without a time zone. It is what the clocks said at the place,
 * and the same moment for everyone who opens the story.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { Item, Story } from '@companion-atlas/story';
import { importText } from '../src/interop/importFile.js';
import { deriveModel, whenLine } from '../src/model/atlasModel.js';
import { exactItems, exactTimes } from '../src/story/exactTimes.js';

const TOKYO = { lat: 35.68, lon: 139.69 };
const PARIS = { lat: 48.86, lon: 2.35 };
const base: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [] };
const pin = (id: string, position: typeof TOKYO | undefined, time: Item['time']): Item =>
  ({ id, type: 'marker', title: id, position, time }) as Item;
const timesOf = (items: Item[]) => items.map((item) => item.time);

afterEach(() => { delete process.env.TZ; });

describe('a time without a time zone', () => {
  it.each(['America/Los_Angeles', 'Asia/Tokyo', 'UTC'])('is the clock at the place, for a reader in %s', (zone) => {
    process.env.TZ = zone;
    const nine = '2026-07-01T09:00:00';
    const story = exactTimes({
      ...base,
      items: [pin('market', TOKYO, nine), pin('cafe', PARIS, { start: nine, stop: '2026-07-01 11:30' })],
      media: [{ id: 'photo', kind: 'image', uri: 'https://example.test/a.jpg', capturedAt: nine, location: PARIS },
        { id: 'scan', kind: 'image', uri: 'https://example.test/b.jpg', capturedAt: nine }],
      scenes: [{ id: 'a', time: nine, camera: { location: TOKYO } }, { id: 'b', time: { at: nine } }],
    });
    expect(timesOf(story.items!)).toEqual(['2026-07-01T00:00:00.000Z', { start: '2026-07-01T07:00:00.000Z', stop: '2026-07-01T09:30:00.000Z' }]);
    expect(story.media!.map((m) => m.capturedAt)).toEqual(['2026-07-01T07:00:00.000Z', '2026-07-01T09:00:00.000Z']);
    expect(story.scenes.map((s) => s.time)).toEqual(['2026-07-01T00:00:00.000Z', { at: '2026-07-01T09:00:00.000Z' }]);
    expect(deriveModel({ ...story, id: 'local-imports' }).memories.filter((m) => !m.undated).map((m) => m.whenTime))
      .toEqual(['9:00 AM', '9:00 AM', '9:00 AM', '9:00 AM', '9:00 AM']);
  });

  it('of a scene is read where its slide shows it: at the point in view', () => {
    const [scene] = exactTimes({ ...base, scenes: [
      { id: 'a', time: '2026-01-01T12:00:00', camera: { lat: 51.2, lon: 1.2, height: 40_000, heading: 120, pitch: -20 } }] }).scenes;
    // The camera is over Kent, and the middle of the picture in France.
    expect(scene!.time).toBe('2026-01-01T11:00:00.000Z');
  });

  it('has its own place at every point of a track', () => {
    const path = [{ ...PARIS, time: '2026-07-01T10:00:00' }, { lat: 51.5, lon: -0.12, time: '2026-07-01T11:30:00' }];
    const [train] = exactItems([{ id: 'train', type: 'track', path }]);
    expect((train as { path: typeof path }).path.map((sample) => sample.time)).toEqual(['2026-07-01T08:00:00.000Z', '2026-07-01T10:30:00.000Z']);
  });

  it('is right on both sides of a clock change, and in the hours that it skips and repeats', () => {
    const at = { lat: 40.7, lon: -74 };
    const read = (...times: string[]) => timesOf(exactItems(times.map((time, i) => pin(String(i), at, time))));
    expect(read('2026-03-08T01:59:59', '2026-03-08T03:00', '2026-03-08T02:30')).toEqual(
      ['2026-03-08T06:59:59.000Z', '2026-03-08T07:00:00.000Z', '2026-03-08T07:30:00.000Z']);
    expect(read('2026-11-01T00:59:59.500', '2026-11-01T02:00', '2026-11-01T01:30')).toEqual(
      ['2026-11-01T04:59:59.500Z', '2026-11-01T07:00:00.000Z', '2026-11-01T05:30:00.000Z']);
  });

  it('gives the range of a story the same hours at every one of its places', () => {
    const timeline = { start: '2026-07-01T09:00:00', stop: '2026-07-01T18:00:00' };
    const range = (...items: Item[]) => { const { start, stop } = exactTimes({ ...base, timeline, items }).timeline!; return [start, stop]; };
    expect(range(pin('a', TOKYO, undefined))).toEqual(['2026-07-01T00:00:00.000Z', '2026-07-01T09:00:00.000Z']);
    expect(range(pin('a', PARIS, undefined), pin('b', TOKYO, undefined))).toEqual(['2026-07-01T00:00:00.000Z', '2026-07-01T16:00:00.000Z']);
    expect(range()).toEqual(['2026-07-01T09:00:00.000Z', '2026-07-01T18:00:00.000Z']);
  });
});

describe('other times', () => {
  it('stay as they are written, and a story that came in once is the same the next time', () => {
    const written = ['2024-05-01', '2024-05', '1926', '2024-05-01T10:00:00Z', '2024-05-01T10:00:00+09:00', '0001-01-01T00:00:00Z'];
    expect(timesOf(exactItems(written.map((time) => pin(time, TOKYO, time))))).toEqual(written);
    const story = exactTimes({ ...base, items: [pin('a', TOKYO, '2026-07-01T09:00:00')], timeline: { start: '2026-07-01', stop: '2026-07-02T12:00:00' } });
    expect(exactTimes(story)).toEqual(story);
  });

  it('are ISO 8601 afterwards, because every browser reads the others in its own way', () => {
    const spellings = ['1923/03/19', 'Mar 19, 1923', '2024-03-01 09:00:00+09', '-0044-03-15T12:00:00'];
    expect(timesOf(exactItems(spellings.map((time) => pin(time, undefined, time))))).toEqual(
      ['1923-03-19', '1923-03-19', '2024-03-01T09:00:00+09:00', '-000044-03-15T12:00:00.000Z']);
  });

  it('at the ends of the calendar stop nothing', () => {
    for (const time of ['+275760-09-12T23:00:00', '-271820-01-01T00:00:00']) {
      expect(() => deriveModel(exactTimes({ ...base, items: [pin('a', TOKYO, time), pin('b', { lat: 21, lon: -157 }, time)] }))).not.toThrow();
    }
  });
});

describe('the files that Atlas opens', () => {
  const line = (file: ReturnType<typeof importText>) => {
    const story = file.story ?? { ...base, id: 'local-imports', items: file.items };
    return deriveModel({ ...story, id: 'local-imports' }).memories.map((m) => whenLine(m));
  };

  it('all read such a time at the place', () => {
    process.env.TZ = 'America/Los_Angeles';
    const kml = `<kml><Placemark><name>Fish market</name><TimeStamp><when>2024-03-01T09:00:00</when></TimeStamp>
      <Point><coordinates>139.69,35.68</coordinates></Point></Placemark></kml>`;
    const geojson = { type: 'Feature', properties: { title: 'Fish market', date: '2024-03-01 09:00' }, geometry: { type: 'Point', coordinates: [139.69, 35.68] } };
    const story = { ...base, items: [pin('Fish market', TOKYO, '2024-03-01T09:00')] };
    for (const [name, text] of [['a.kml', kml], ['a.geojson', JSON.stringify(geojson)], ['a.json', JSON.stringify(story)]] as const) {
      expect([name, line(importText(name, text))]).toEqual([name, ['Mar 1, 2024 · 9:00 AM GMT+9']]);
    }
    // The points of a GPX file are in UTC, whether they say so or not.
    const gpx = '<gpx><wpt lat="35.68" lon="139.69"><time>2024-03-01T00:00:00</time><name>Fish market</name></wpt></gpx>';
    expect(line(importText('a.gpx', gpx))).toEqual(['Mar 1, 2024 · 9:00 AM GMT+9']);
  });
});
