/**
 * The list, the time bar and the globe have to agree on when things happen,
 * for any year and wherever the reader is.
 */
import * as Cesium from 'cesium';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { storyToCzml, type Item, type Story } from '@companion-atlas/story';
import { deriveModel as derive, type AtlasModel } from '../src/model/atlasModel.js';
import { clockMs } from '../src/model/cesiumClock.js';
import { fromDateTimeLocal, keepClock, momentClock, toDateTimeLocal } from '../src/scenes/SceneEditor.js';
import { exactTimes } from '../src/story/exactTimes.js';

/** The model of a story as it is after it came in: with the instant of every time. */
const deriveModel = (story: Story) => derive(exactTimes(story));

beforeEach(() => { process.env.TZ = 'America/Los_Angeles'; });
afterEach(() => { delete process.env.TZ; vi.unstubAllGlobals(); });

const ROME = { lat: 41.9, lon: 12.5 };
const PARIS = { lat: 48.86, lon: 2.35 };
const TOKYO = { lat: 35.68, lon: 139.69 };
const AUCKLAND = { lat: -36.85, lon: 174.76 };
const NEW_YORK = { lat: 40.71, lon: -74 };

const base: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [] };
const marker = (id: string, position: { lat: number; lon: number }, at?: string): Item =>
  ({ id, type: 'marker', title: id, position, ...(at ? { time: { at } } : {}) });
const line = (id: string, at?: string): Item =>
  ({ id, type: 'line', positions: [ROME, PARIS], ...(at ? { time: { at } } : {}) });

/** Whether the globe draws this item when the clock reads `ms`. */
function drawnAt(story: Story, model: AtlasModel, id: string, ms: number): boolean {
  const { czml } = storyToCzml(exactTimes(story));
  const packet = czml.find((p) => p.id === id);
  if (!packet) throw new Error('no packet ' + id);
  if (!packet.availability) return true;
  const [from, to] = packet.availability.split('/').map((t) => Date.parse(t));
  return ms >= from! && ms <= to!;
}
const inside = (model: AtlasModel) => model.memories.map((m) =>
  m.timeMs >= model.timeline.startMs && m.timeMs <= model.timeline.stopMs);

describe('dates outside 1000–9999', () => {
  it.each([
    ['0079-08-24', 'Aug 24, 79'],
    ['0900', '900'],
    ['1000-01-01', 'Jan 1, 1000'],
    ['9998-12-31', 'Dec 31, 9998'],
  ])('shows %s instead of crashing', (at, label) => {
    const model = deriveModel({ ...base, items: [marker('a', ROME, at)] });
    expect(model.memories[0]!.whenDate).toBe(label);
  });

  it('shows an old time of day', () => {
    const [m] = deriveModel({ ...base, items: [marker('a', ROME, '0079-08-24T13:00:00')] }).memories;
    expect([m!.whenDate, m!.whenTime]).toEqual(['Aug 24, 79', '1:00 PM']);
  });

  it('can be typed into a scene, one digit at a time', () => {
    for (const value of ['0001-05-01T10:00', '0019-05-01T10:00', '0192-05-01T10:00', '1923-05-01T10:00']) {
      const stored = fromDateTimeLocal(value, momentClock(PARIS))!;
      expect(toDateTimeLocal(stored, momentClock(PARIS))).toBe(value);
    }
  });
});

describe('the globe and the clock', () => {
  it('reaches a shape or unlisted point dated after the last stop', () => {
    const story = { ...base, items: [marker('a', ROME, '2026-03-01T09:00:00Z'), line('road', '2026-03-10')] };
    const model = deriveModel(story);
    expect(drawnAt(story, model, 'road', model.timeline.stopMs)).toBe(true);
  });

  it.each([
    ['a date alone, far east', marker('a', AUCKLAND, '2026-01-10')],
    ['a year alone', marker('a', ROME, '1926')],
    ['a local time read far away', marker('a', TOKYO, '2024-03-01T09:00:00')],
  ])('draws an undated line at the stop for %s', (_name, stop) => {
    const story = { ...base, items: [stop, line('road')] };
    const model = deriveModel(story);
    expect(drawnAt(story, model, 'road', model.memories[0]!.timeMs)).toBe(true);
  });

  it('draws an undated line at the last stop of an authored range', () => {
    const story = {
      ...base,
      timeline: { start: '2026-03-02T00:00:00Z', stop: '2026-03-19T00:00:00Z' },
      items: [marker('a', NEW_YORK, '2026-03-02'), marker('b', NEW_YORK, '2026-03-19'), line('road')],
    };
    const model = deriveModel(story);
    expect(inside(model)).toEqual([true, true]);
    expect(drawnAt(story, model, 'road', model.memories[1]!.timeMs)).toBe(true);
  });

  it('draws a timed item when its stop is selected', () => {
    const story = { ...base, items: [marker('a', TOKYO, '2024-03-01T09:00:00')] };
    const model = deriveModel(story);
    expect(drawnAt(story, model, 'a', model.memories[0]!.timeMs)).toBe(true);
  });
});

describe('an authored range', () => {
  it('written without offsets is read on the stops’ clock, not the reader’s', () => {
    const story: Story = {
      ...base,
      timeline: { start: '2026-07-01T09:00:00', stop: '2026-07-01T18:00:00' },
      scenes: ['09', '12', '18'].map((h) => ({
        id: h, title: h, time: `2026-07-01T${h}:00:00`, camera: { location: TOKYO },
      })),
    };
    expect(inside(deriveModel(story))).toEqual([true, true, true]);
  });

  it('stays narrow when there is a stop on every day around it', () => {
    const story: Story = {
      ...base,
      timeline: { start: '2026-03-10', stop: '2026-03-12' },
      scenes: Array.from({ length: 31 }, (_, i) => ({
        id: 'd' + (i + 1), title: 'd', time: `2026-03-${String(i + 1).padStart(2, '0')}`, camera: { location: PARIS },
      })),
    };
    const model = deriveModel(story);
    const shown = model.memories.filter((_, i) => inside(model)[i]).map((m) => m.day);
    expect(shown).toEqual(['2026-03-10', '2026-03-11', '2026-03-12']);
  });
});

describe('a date alone', () => {
  it('is the same day in UTC and at its place', () => {
    const [m] = deriveModel({ ...base, items: [marker('a', AUCKLAND, '2026-01-01')] }).memories;
    expect(new Date(m!.timeMs).toISOString().slice(0, 10)).toBe('2026-01-01');
    expect(new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland' }).format(m!.timeMs)).toBe('2026-01-01');
  });
});

describe('a time written with a space', () => {
  it('is local to the place, like the T form', () => {
    const [m] = deriveModel({ ...base, items: [marker('a', TOKYO, '2024-03-01 09:00')] }).memories;
    expect([m!.whenDate, m!.whenTime]).toEqual(['Mar 1, 2024', '9:00 AM']);
  });
});

describe('a scene’s typed time', () => {
  it('reads the same after a view is captured or cleared', () => {
    const [tokyo, none] = [momentClock(TOKYO), momentClock(undefined)];
    const typed = fromDateTimeLocal('2026-07-01T20:00', none)!;
    const moved = keepClock(typed, none, tokyo)!;
    expect(toDateTimeLocal(moved, tokyo)).toBe('2026-07-01T20:00');
    expect(keepClock(moved, tokyo, none)).toBe(typed);
    expect(keepClock(moved, tokyo, tokyo)).toBeUndefined();
  });

  it('leaves dates and spans as written', () => {
    expect(keepClock('1923-03-02', momentClock(undefined), momentClock(TOKYO))).toBeUndefined();
    const span = { start: '2026-07-01T00:00:00Z', stop: '2026-07-02T00:00:00Z' };
    expect(keepClock(span, momentClock(undefined), momentClock(TOKYO))).toBeUndefined();
  });
});

describe('the playhead in the first century', () => {
  it.each(['0079-08-24T12:00:00.000Z', '0000-02-29T12:00:00.000Z', '-000044-03-15T12:00:00.000Z', '2026-07-01T09:30:15.250Z'])('reads %s back from the globe', (iso) => {
    expect(new Date(clockMs(Cesium.JulianDate.fromDate(new Date(iso)))).toISOString()).toBe(iso);
  });
});

describe('the playhead reads back the instant it was given', () => {
  // A stop is found by its exact instant, and a date alone can sit on the last
  // millisecond of its day, where a truncated read shows an hour nobody wrote.
  it('to the millisecond', () => {
    const lost: string[] = [];
    for (const base of ['2026-01-10T10:59:59.999Z', '2026-07-01T09:30:00.000Z', '1969-12-31T23:59:59.999Z', '1923-03-19T12:00:00.001Z']) {
      for (let step = 0; step < 500; step += 1) {
        const ms = Date.parse(base) + step * 7_919;
        const read = clockMs(Cesium.JulianDate.fromDate(new Date(ms)));
        if (read !== ms) lost.push(`${new Date(ms).toISOString()} read as ${new Date(read).toISOString()}`);
      }
    }
    expect(lost.slice(0, 3)).toEqual([]);
  });
});

describe('the edges of an authored range', () => {
  // Every stop fits, so nothing widens the clock: the bounds themselves must be right.
  it('written without offsets are those hours where the stops are', () => {
    const story: Story = { ...base, timeline: { start: '2026-07-01T09:00:00', stop: '2026-07-01T18:00:00' },
      scenes: [{ id: 'a', title: 'a', time: '2026-07-01T10:00:00', camera: { location: TOKYO } }] };
    const { startMs, stopMs } = deriveModel(story).timeline;
    expect([startMs, stopMs]).toEqual([Date.parse('2026-07-01T00:00:00Z'), Date.parse('2026-07-01T09:00:00Z')]);
  });

  it.each(['2026', '2026-03'])('are not moved by a stop known only to %s', (vague) => {
    const story: Story = { ...base, timeline: { start: '2026-03-10', stop: '2026-03-12' },
      scenes: ['2026-03-10', '2026-03-11', vague].map((time, i) => ({ id: String(i), title: 's', time, camera: { location: PARIS } })) };
    expect(deriveModel(story).timeline.startMs).toBeGreaterThanOrEqual(Date.parse('2026-03-09T00:00:00Z'));
  });

  it.each(['2026-03-12T00:00:00Z', '2026-03-12T10:00:00Z'])('ending %s still draw a shape dated that day, and no later one', (stop) => {
    const story = { ...base, timeline: { start: '2026-03-10T00:00:00Z', stop },
      items: [marker('a', PARIS, '2026-03-10'), line('walk', '2026-03-12'), line('later', '2026-03-13'),
        line('afterwards', '2026-03-12T15:00:00Z')] };
    const model = deriveModel(story);
    expect(drawnAt(story, model, 'walk', model.timeline.stopMs)).toBe(true);
    expect(drawnAt(story, model, 'later', model.timeline.stopMs)).toBe(false);
    // Timed after the clock ends, so it is not moved into it.
    expect(drawnAt(story, model, 'afterwards', model.timeline.stopMs)).toBe(false);
  });

  it('open-ended with 9999-12-31 still load on the globe', async () => {
    const road: Item = { id: 'road', type: 'line', positions: [NEW_YORK, PARIS], time: { start: '2020-01-01', end: '9999-12-31' } };
    const story = { ...base, items: [marker('a', NEW_YORK, '2026-01-01'), road] };
    const model = deriveModel(story);
    const { czml } = storyToCzml(exactTimes(story));
    // The loader names the browser's image type while telling values apart.
    vi.stubGlobal('Image', class {});
    const source = await Cesium.CzmlDataSource.load(czml.filter((p) => p.id === 'document' || p.id === 'road'));
    expect(source.entities.getById('road')!.isAvailable(Cesium.JulianDate.fromIso8601('2026-01-01T12:00:00Z'))).toBe(true);
  });
});
