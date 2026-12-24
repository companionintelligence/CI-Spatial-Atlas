/**
 * A placement on the clock is not a fact about the trip: stops with a date
 * alone or no date must not gain a time, a speed or an order nobody wrote, and
 * nothing listed or drawn may drop out when a scene points at it.
 */
import * as Cesium from 'cesium';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type Item, type Scene, type Story } from '@companion-atlas/story';
import { activeMemoryAt, deriveModel as derive, nearestMemory, placeSummaries } from '../src/model/atlasModel.js';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { buildMemoryLayer } from '../src/renderers/CesiumStoryViewer.js';
import { selectMemories } from '../src/renderers/xr/memoryIndex.js';
import { openingMoment, opensAt } from '../src/renderers/xr/journeyPlayback.js';
import { journeyLinks } from '../src/renderers/xr/pathData.js';
import { sceneMediaPool } from '../src/scenes/sceneMedia.js';
import { exactTimes } from '../src/story/exactTimes.js';
import { importedOverlayIds } from '../src/story/localStory.js';
import { latestLocated } from '../src/story/resume.js';
import { travelLegs } from '../src/story/travel.js';
import { AtlasJournal } from '../src/ui/AtlasJournal.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { rulerLabels, timeStops } from '../src/ui/timeScale.js';

/** The model of a story as it is after it came in: with the instant of every time. */
const deriveModel = (story: Story) => derive(exactTimes(story));

beforeEach(() => { process.env.TZ = 'America/Los_Angeles'; });
afterEach(() => { delete process.env.TZ; });

const CHICAGO = { lat: 41.88, lon: -87.63 };
const NEW_YORK = { lat: 40.71, lon: -74 };
const LONDON = { lat: 51.5, lon: -0.12 };
const AUCKLAND = { lat: -36.85, lon: 174.76 };
const HONOLULU = { lat: 21.31, lon: -157.86 };
const ROME = { lat: 41.9, lon: 12.5 };
const NAPLES = { lat: 40.85, lon: 14.27 };
const PALERMO = { lat: 38.12, lon: 13.36 };
const ALPS = { lat: 45.9, lon: 6.87 };

const base: Story = { schema: 'companion.atlas/story@1', id: 's', title: 'S', scenes: [] };
type At = { lat: number; lon: number };
const marker = (id: string, position: At, at?: string): Item =>
  ({ id, type: 'marker', title: id, position, ...(at ? { time: { at } } : {}) });
const modelOf = (...items: Item[]) => deriveModel({ ...base, createdAt: '2026-12-23T10:00:00Z', items });

describe('stops dated but not timed', () => {
  it.each([
    ['Chicago then New York', CHICAGO, NEW_YORK],
    ['London then New York', LONDON, NEW_YORK],
    ['Auckland then Honolulu', AUCKLAND, HONOLULU],
  ])('claim no speed or travel time: %s', (_name, a, b) => {
    const { memories } = modelOf(marker('first', a, '2026-05-01'), marker('second', b, '2026-05-01'));
    const [leg] = travelLegs(memories);
    expect(leg).toMatchObject({ mode: 'invalid', minimumKmh: null });
  });

  it('keep the order they were listed in on the same date', () => {
    expect(modelOf(marker('first', CHICAGO, '2026-05-01'), marker('second', NEW_YORK, '2026-05-01'))
      .memories.map((m) => m.id)).toEqual(['first', 'second']);
  });

  it('show the same day in the scene picture list as in the stop list', () => {
    const pool = sceneMediaPool({ ...base, items: [{
      id: 'p', type: 'photo', position: NEW_YORK, time: { at: '1923-03-19' }, placeName: 'Ellis Island',
      media: { url: 'https://example.test/p.jpg' },
    }] });
    expect(pool.candidates[0]!.detail).toContain('Mar 19, 1923');
  });
});

describe('a tour whose scenes have no dates', () => {
  const stop = (id: string, location: At, time?: string): Scene => ({ id, title: id, time, camera: { location, range: 2600 } });
  const scenes = [stop('rome', ROME), stop('naples', NAPLES), stop('palermo', PALERMO)];
  const timeline = { start: '2026-01-01', stop: '2026-02-01' };
  const way = (story: Partial<Story>) => {
    const { memories } = deriveModel({ ...base, ...story });
    const { entities } = buildMemoryLayer(memories, null, true);
    const lines = entities.values.flatMap(({ polyline }) => polyline?.positions?.getValue(Cesium.JulianDate.now()) ? [polyline.positions.getValue(Cesium.JulianDate.now()).length] : []);
    return { lines, links: journeyLinks(memories).length, traveler: !!entities.getById('atlas-traveler') };
  };

  it('is one line in the order of its author, also with a clock of its own', () => {
    expect(way({ scenes })).toEqual({ lines: [3], links: 2, traveler: false });
    expect(way({ scenes, timeline })).toEqual({ lines: [3], links: 2, traveler: false });
    // Between two dates, nobody knows where one without a date belongs.
    expect(way({ scenes: [stop('rome', ROME, '2026-01-05T10:00:00Z'), scenes[1]!, stop('palermo', PALERMO, '2026-01-07T10:00:00Z')] }))
      .toEqual({ lines: [2], links: 1, traveler: true });
  });

  it('starts from the beginning of the clock in the headset', () => {
    const model = deriveModel({ ...base, scenes, timeline });
    const { startMs, stopMs } = model.timeline;
    expect(stopMs).toBeGreaterThan(startMs);
    expect(opensAt(model.memories[0]!, model.timeline)).toEqual({ id: 'rome', timeMs: startMs });
    expect(openingMoment(model.memories, model.timeline, null).timeMs).toBe(startMs);
  });
});

describe('a stop with no date is not the newest', () => {
  const { memories, timeline } = modelOf(
    marker('jan', ROME, '2026-01-05'), marker('jun', ROME, '2026-06-20'),
    marker('nodate', NAPLES), marker('nodate2', NAPLES),
  );

  it('for Latest, the journal, the headset list or the headset’s opening', () => {
    expect(latestLocated(memories)!.id).toBe('jun');
    expect(selectMemories(memories, { order: 'recent', text: '', category: null, initial: null }).map((m) => m.id)).toEqual(['jun', 'jan', 'nodate', 'nodate2']);
    expect(openingMoment(memories, timeline, null).id).toBe('jun');
    const markup = renderToStaticMarkup(createElement(AtlasJournal, {
      story: base, memories, selected: null, sample: false,
      onClose: () => {}, onSelect: () => {}, onPlay: () => {}, onMedia: () => {},
    }));
    const order = ['jun', 'jan', 'nodate'].map((id) => markup.indexOf('>' + id + '<'));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order.every((i) => i >= 0)).toBe(true);
  });

  it('for the headset, which takes the stop nearest in time', () => {
    const later: Item = { id: 'road', type: 'line', positions: [ROME, NAPLES], time: { at: '2026-03-01T10:00:00Z' } };
    const model = modelOf(marker('jan', ROME, '2026-01-05'), marker('nodate', NAPLES), later);
    expect(nearestMemory(model.memories, model.timeline.stopMs)!.id).toBe('jan');
    const none = modelOf(marker('nodate', NAPLES), later, { ...later, id: 'road2', time: { at: '2026-04-01T10:00:00Z' } });
    expect(nearestMemory(none.memories, none.timeline.stopMs)).toBeNull();
  });

  it('still counts as latest when nothing is dated', () => {
    expect(latestLocated(modelOf(marker('a', ROME), marker('b', NAPLES)).memories)!.id).toBe('b');
  });

  it('adds no date to a place’s visit range', () => {
    const { memories: visits } = deriveModel({ ...base, scenes: [
      { id: 'a', title: 'a', place: 'Home', time: '2026-01-05T10:00:00Z', camera: { location: ROME } },
      { id: 'b', title: 'b', place: 'Home', camera: { location: ROME } },
      { id: 'c', title: 'c', place: 'Away', time: '2026-06-20T10:00:00Z', camera: { location: NAPLES } },
    ] });
    const home = placeSummaries(visits).find((p) => p.name === 'Home')!;
    expect(home.visits).toBe(2);
    expect(home.lastMs).toBe(home.firstMs);
    const none = placeSummaries(modelOf(marker('x', ROME), marker('y', ROME)).memories);
    expect(none.every((p) => !Number.isFinite(p.firstMs))).toBe(true);
  });
});

describe('the time bar beside untimed waypoints and a recorded track', () => {
  const track: Item = { id: 't', type: 'track', path: [8, 9, 10, 11].map((h) => ({
    lat: 45.9 + h / 1000, lon: 6.87, time: `2026-07-01T${String(h).padStart(2, '0')}:00:00Z`,
  })) };
  const model = deriveModel({ ...base, items: [marker('hut', ALPS), marker('col', ALPS), track] });
  const at = (ms: number) => renderToStaticMarkup(createElement(TimeMachine, {
    model, activeMemory: activeMemoryAt(model.memories, ms), currentMs: ms, playing: false, sunLighting: true,
    onTogglePlay: () => {}, onToggleSun: () => {}, onScrub: () => {}, onScrubEnd: () => {}, onStep: () => {},
  }));

  it('keeps its times', () => {
    const { startMs, stopMs } = model.timeline;
    const labels = rulerLabels(timeStops(model.memories.filter((m) => !m.undated), startMs, stopMs), startMs, stopMs, 900);
    expect(labels.some((l) => /\d:\d\d/.test(l.label))).toBe(true);
    expect(at(stopMs)).not.toContain('Date unknown');
  });

  // Choosing one would open its card and fly there instead of following the walk.
  it('leaves the clock to the track', () => {
    const half = (model.timeline.startMs + model.timeline.stopMs) / 2;
    for (const reverse of [false, true]) {
      expect(activeMemoryAt(model.memories, model.timeline.startMs, reverse)).toBeNull();
      expect(activeMemoryAt(model.memories, half, reverse)).toBeNull();
      expect(activeMemoryAt(model.memories, model.timeline.stopMs, reverse)).toBeNull();
    }
  });

  it('still says so when one is chosen by hand', () => {
    const markup = renderToStaticMarkup(createElement(TimeMachine, {
      model, activeMemory: model.memories[0]!, currentMs: model.timeline.stopMs, playing: false, sunLighting: true,
      onTogglePlay: () => {}, onToggleSun: () => {}, onScrub: () => {}, onScrubEnd: () => {}, onStep: () => {},
    }));
    expect(markup).toContain('Date unknown');
  });

  it('still shows one of them when nothing at all is dated', () => {
    const only = deriveModel({ ...base, items: [marker('hut', ALPS), marker('col', ALPS)] });
    expect(only.timeline.stopMs).toBe(only.timeline.startMs);
    expect(activeMemoryAt(only.memories, only.timeline.startMs)).not.toBeNull();
  });
});

describe('a saved local story with photos attached to scenes', () => {
  const sample: Story = { ...base, id: 'demo' };
  const photo = (id: string, position: At): Item =>
    ({ id, type: 'photo', title: id, position, media: { url: `https://example.test/${id}.jpg` }, source: { kind: 'upload' } });
  const reopen = (items: Item[], scenes: Scene[]) => {
    const file = importText('x.story.json', JSON.stringify({ ...base, id: 'local-imports', items, scenes }));
    const { baseStory, importedItems } = resolveImportedStory(sample, true, [file]);
    const model = deriveModel(baseStory!);
    // Photos are in the overlay too, for the Images checkbox.
    const shown = new Set(model.memories.map((m) => m.id));
    return { model, overlay: importedOverlayIds(importedItems, model).filter((id) => !shown.has(id)) };
  };

  it('keeps both when the scene has no view', () => {
    const { model, overlay } = reopen(
      [photo('temple', ROME), photo('river', NAPLES)],
      [{ id: 'sc', title: 'Summer', itemIds: ['temple', 'river'] }],
    );
    expect(model.memories.map((m) => m.id).sort()).toEqual(['river', 'sc', 'temple']);
    expect(overlay).toEqual([]);
  });

  it('keeps the second photo when the scene has a view over the first', () => {
    const { model, overlay } = reopen(
      [photo('temple', ROME), photo('river', NAPLES)],
      [{ id: 'sc', title: 'Summer', itemIds: ['temple', 'river'], camera: { ...ROME, height: 900, pitch: -90 } }],
    );
    expect(model.memories.map((m) => m.id)).toEqual(expect.arrayContaining(['river', 'sc']));
    expect(overlay).toEqual([]);
  });

  it('pins a scene at its one item, not where a tilted camera stood', () => {
    const { model, overlay } = reopen(
      [marker('summit', ALPS, '2026-07-01T10:00:00Z')],
      [{ id: 'sc', title: 'The climb', itemIds: ['summit'], time: '2026-07-01T10:00:00Z',
        camera: { lat: 45.72, lon: 6.87, height: 14800, heading: 0, pitch: -20 } }],
    );
    expect(model.memories).toHaveLength(1);
    expect(model.memories[0]).toMatchObject({ id: 'sc', lat: ALPS.lat, lon: ALPS.lon });
    expect(overlay).toEqual([]);
  });

  it.each([[-20, 0.37], [-55, 0.09], [-90, 0]])('puts the pin of a view with nothing attached where it looks when pitched %d', (pitch, north) => {
    const [m] = deriveModel({ ...base, scenes: [
      { id: 'v', title: 'View', camera: { ...ALPS, height: 14800, heading: 0, pitch } },
    ] }).memories;
    expect(m!.lat! - ALPS.lat).toBeCloseTo(north, 2);
    expect(m!.lon).toBeCloseTo(ALPS.lon, 6);
  });

  it('keeps a photo’s date when the scene over it has none', () => {
    const { model, overlay } = reopen(
      [{ ...photo('temple', ROME), time: { at: '2026-07-01T10:00:00Z' } }],
      [{ id: 'sc', title: 'Notes', itemIds: ['temple'], camera: { ...ROME, height: 900, pitch: -90 } }],
    );
    expect(model.memories.map((m) => [m.id, m.whenDate])).toEqual([['temple', 'Jul 1, 2026'], ['sc', 'Date unknown']]);
    expect(overlay).toEqual([]);
  });

  it('shows a tilted view’s time as typed', () => {
    const [m] = deriveModel({ ...base, scenes: [
      { id: 'v', title: 'View', time: '2026-07-01T00:00:00Z', camera: { lat: 35.68, lon: 139.69, height: 9000, pitch: -20 } },
    ] }).memories;
    expect([m!.whenDate, m!.whenTime]).toEqual(['Jul 1, 2026', '9:00 AM']);
  });
});
