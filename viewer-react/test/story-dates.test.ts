/**
 * Stories must not be shown on the wrong day, given a date nobody entered, or
 * lose stops for want of one.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildScrapbookStory, type Item, type Story } from '@companion-atlas/story';
import { activeMemoryAt, deriveModel as derive, whenLine } from '../src/model/atlasModel.js';
import { civilTime } from '../src/model/civilTime.js';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { exactTimes } from '../src/story/exactTimes.js';
import { importedOverlayIds } from '../src/story/localStory.js';
import { sceneFromMemory } from '../src/scenes/model.js';
import { withAuthoredScenes } from '../src/scenes/story.js';
import { buildDeck } from '../src/ui/sceneDeck.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { rulerLabels } from '../src/ui/timeScale.js';

/** The model of a story as it is after it came in: with the instant of every time. */
const deriveModel = (story: Story) => derive(exactTimes(story));

// Nothing here may depend on where the reader happens to be.
beforeEach(() => { process.env.TZ = 'America/Los_Angeles'; });
afterEach(() => { delete process.env.TZ; });

const point = (title: string | undefined, lat: number, lon: number, properties: object = {}) => ({
  type: 'Feature',
  properties: { ...(title ? { title } : {}), ...properties },
  geometry: { type: 'Point', coordinates: [lon, lat] },
});
const family = () => importText('family.geojson', JSON.stringify({
  type: 'FeatureCollection',
  features: [
    point('Naples', 40.8518, 14.2681, { date: '1923-03-02' }),
    point('Ellis Island', 40.6995, -74.0396, { date: '1923-03-19' }),
    point('The bakery', 41.8781, -87.6298, { decade: '1920s' }),
    point('First apartment', 41.9, -87.65),
  ],
}));
const sample: Story = { schema: 'companion.atlas/story@1', id: 'demo', title: 'Demo', scenes: [] };
const local = () => {
  const file = family();
  return resolveImportedStory(sample, true, [file]).baseStory!;
};
const inZone = (ms: number, zone: string) => civilTime(ms, zone).whenDate;
const marker = (id: string, lat: number, lon: number, at?: string): Item =>
  ({ id, type: 'marker', title: id, position: { lat, lon }, ...(at ? { time: { at } } : {}) });
const storyOf = (...items: Item[]): Story => ({ ...sample, createdAt: '2026-12-23T10:00:00Z', items });
const timeBar = (model: ReturnType<typeof deriveModel>, currentMs: number) =>
  renderToStaticMarkup(createElement(TimeMachine, {
    model, activeMemory: null, currentMs, playing: false, sunLighting: true,
    onTogglePlay: () => {}, onToggleSun: () => {}, onScrub: () => {}, onScrubEnd: () => {}, onStep: () => {},
  }));

describe('a date with no time of day', () => {
  it('is that day at its place, with no time invented', () => {
    const [naples, ellis] = deriveModel(local()).memories;
    expect([naples!.whenDate, ellis!.whenDate]).toEqual(['Mar 2, 1923', 'Mar 19, 1923']);
    expect(ellis!.whenTime).toBe('');
    expect(whenLine(ellis!)).toBe('Mar 19, 1923');
    // The clock and the globe format the instant, so it has to be that day too.
    expect(inZone(ellis!.timeMs, 'America/New_York')).toBe('Mar 19, 1923');
  });

  it('gives the clock the days written, not the UTC midnights either side', () => {
    const { timeline, memories } = deriveModel(local());
    expect([timeline.startMs, timeline.stopMs]).toEqual([memories[0]!.timeMs, memories[1]!.timeMs]);
    expect(inZone(timeline.startMs, 'America/New_York')).toBe('Mar 2, 1923');
    expect(inZone(timeline.stopMs, 'Europe/Rome')).toBe('Mar 19, 1923');
  });

  it('stays on its day at either end of the zones, inside the timeline', () => {
    const model = deriveModel({
      ...sample,
      items: [
        { id: 'apia', type: 'marker', title: 'Apia', position: { lat: -13.83, lon: -171.76 }, time: { at: '2026-01-10' } },
        { id: 'hilo', type: 'marker', title: 'Hilo', position: { lat: 19.72, lon: -155.08 }, time: { at: '2026-01-12' } },
      ],
    });
    expect(model.memories.map((m) => m.whenDate)).toEqual(['Jan 10, 2026', 'Jan 12, 2026']);
    for (const m of model.memories) {
      expect(m.timeMs).toBeGreaterThanOrEqual(model.timeline.startMs);
      expect(m.timeMs).toBeLessThanOrEqual(model.timeline.stopMs);
    }
  });

  it('prints only as much as was written', () => {
    const [year, month] = deriveModel({
      ...sample,
      items: [
        { id: 'y', type: 'marker', title: 'Y', position: { lat: 41, lon: -87 }, time: { at: '1926' } },
        { id: 'm', type: 'marker', title: 'M', position: { lat: 41, lon: -87 }, time: { at: '1927-03' } },
      ],
    }).memories;
    expect([year!.whenDate, month!.whenDate]).toEqual(['1926', 'Mar 1927']);
  });

  it('reads a time without an offset as the clock at the place', () => {
    const [m] = deriveModel({
      ...sample,
      items: [{ id: 't', type: 'marker', title: 'T', position: { lat: 35.68, lon: 139.69 }, time: { at: '2024-03-01T09:00:00' } }],
    }).memories;
    expect([m!.whenDate, m!.whenTime]).toEqual(['Mar 1, 2024', '9:00 AM']);
  });

  it('prints a year written as a date, through the importer', () => {
    const file = importText('y.geojson', JSON.stringify({ type: 'FeatureCollection', features: [
      point('Bakery', 41.88, -87.63, { date: '1926' }),
      point('Ellis Island', 40.7, -74.04, { date: '1923-03-19' }),
    ] }));
    const { baseStory } = resolveImportedStory(sample, true, [file]);
    expect(deriveModel(baseStory!).memories.map((m) => m.whenDate)).toEqual(['Mar 19, 1923', '1926']);
  });

  it('prints no time of day on the time bar when the clock rests on it', () => {
    const model = deriveModel(local());
    const markup = timeBar(model, model.timeline.startMs);
    expect(markup).toContain('Mar 2, 1923');
    expect(markup).not.toMatch(/\d:\d\d/);
  });

  it('prints no time of day on the ruler of a short dateless-time trip', () => {
    const { memories, timeline } = deriveModel(storyOf(
      marker('a', 35.68, 139.69, '2026-03-02'), marker('b', 35.01, 135.77, '2026-03-04'),
    ));
    const labels = rulerLabels(memories, timeline.startMs, timeline.stopMs, 900).map((m) => m.label);
    expect(labels).toEqual(['Mar 2', 'Mar 4']);
  });

  it('is shown the same way on its slide and in a scene made from it', () => {
    const { memories } = deriveModel(local());
    const slide = buildDeck(local(), { memories })[1]!;
    expect(slide.when).toEqual({ date: 'Mar 19, 1923', time: '' });
    expect(sceneFromMemory(memories[1]!).time).toBe('1923-03-19');
  });
});

describe('a time written without an offset', () => {
  it('stays inside the timeline, so the stop can be reached', () => {
    const model = deriveModel(storyOf(
      marker('a', 35.68, 139.69, '2024-03-01T09:00:00'), marker('b', 35.68, 139.69, '2024-03-01T15:00:00'),
    ));
    for (const m of model.memories) {
      expect(m.timeMs).toBeGreaterThanOrEqual(model.timeline.startMs);
      expect(m.timeMs).toBeLessThanOrEqual(model.timeline.stopMs);
    }
  });
});

describe('a stop with no date', () => {
  it('leaves a usable clock when nothing at all is dated', () => {
    const model = deriveModel(storyOf(marker('a', 1, 1), marker('b', 2, 2)));
    // Not one line of "Date unknown" for each: the time bar says it once.
    expect(model.memories.map((m) => whenLine(m))).toEqual(['', '']);
    expect([model.timeline.startMs, model.timeline.stopMs].every(Number.isFinite)).toBe(true);
    expect(timeBar(model, model.timeline.stopMs)).toContain('No dates on this map');
  });

  it('is listed after the dated ones and says it has none', () => {
    const model = deriveModel(local());
    expect(model.memories.map((m) => m.title)).toEqual(['Naples', 'Ellis Island', 'The bakery', 'First apartment']);
    expect(model.stats.memories).toBe(4);
    const bakery = model.memories[2]!;
    expect(bakery).toMatchObject({ undated: true, whenDate: 'Date unknown', whenTime: '' });
    expect(whenLine(bakery)).toBe('Date unknown');
    expect(Number.isFinite(bakery.timeMs)).toBe(true);
    // The clock reaching the end must land on the last real date, not a guess.
    expect(activeMemoryAt(model.memories, model.timeline.stopMs)!.title).toBe('Ellis Island');
  });

  it('gets no date on its slide, in a scene, or in a saved journey', () => {
    const { memories } = deriveModel(local());
    expect(buildDeck(local(), { memories })[2]!.when).toBeNull();
    expect(sceneFromMemory(memories[2]!).time).toBeUndefined();
    const journey = buildScrapbookStory(memories.map((m) => ({ ...m, media: undefined })));
    expect(journey.scenes.map((s) => s.time)).toEqual(['1923-03-02', '1923-03-19', undefined, undefined]);
    expect(journey.title).not.toMatch(/1926|20\d\d/);
  });

  it('leaves bare points and drawn annotations on the map only', () => {
    const model = deriveModel({
      ...sample,
      items: [
        { id: 'bare', type: 'marker', position: { lat: 1, lon: 1 } },
        { id: 'drawn', type: 'marker', title: 'Pin', position: { lat: 2, lon: 2 }, source: { kind: 'manual' } },
      ],
    });
    expect(model.memories).toEqual([]);
  });

  it('is not given one when it is an authored scene', () => {
    const [m] = deriveModel({ ...sample, scenes: [{ id: 's', title: 'Untimed', camera: { lat: 48.86, lon: 2.34 } }] }).memories;
    expect(m).toMatchObject({ undated: true, whenDate: '', whenTime: '', lat: 48.86, lon: 2.34 });
  });
});

describe('a saved local story, reopened', () => {
  it('lists every stop it listed before, plus the scenes written on it', () => {
    const before = deriveModel(local()).memories.map((m) => m.id);
    const saved = withAuthoredScenes(local(), [
      { id: 'trunk', title: 'The trunk', time: '1923-03-02T08:00:00Z', camera: { lat: 34.3, lon: -36.1 } },
    ]);
    const file = importText('my-local-atlas.story.json', JSON.stringify(saved));
    const { baseStory, importedItems } = resolveImportedStory(sample, true, [file]);
    const model = deriveModel(baseStory!);
    expect(model.memories.map((m) => m.id)).toEqual(expect.arrayContaining([...before, 'trunk']));
    expect(model.memories).toHaveLength(before.length + 1);
    expect(model.stats.places).toBeGreaterThan(0);
    // Listed stops have pins, so they are not drawn a second time underneath.
    expect(importedOverlayIds(importedItems, model)).toEqual([]);
  });
});
