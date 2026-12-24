/**
 * Map files are full of places that have a name and no date. They are memories like the others: they have
 * a pin, a card and a line in the list, and "Next" goes to them. Nothing says when they were.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Item, Story } from '@companion-atlas/story';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { deriveModel, type AtlasMemory, type AtlasModel } from '../src/model/atlasModel.js';
import { filePlaces, memoryLine, undatedLine } from '../src/story/filePlaces.js';
import { importedOverlayIds, localStoryBase } from '../src/story/localStory.js';
import { adjacentMemory, latestLocated } from '../src/story/resume.js';
import { AtlasJournal } from '../src/ui/AtlasJournal.js';
import { MemoryInspector } from '../src/ui/MemoryInspector.js';
import { ScrapbookDrawer } from '../src/ui/ScrapbookDrawer.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { rulerLabels } from '../src/ui/timeScale.js';
import { mount, words } from './mount.js';

const none = () => {};
const sample: Story = { schema: 'companion.atlas/story@1', id: 'demo', title: 'Demo', scenes: [] };
const placemark = (name: string, lon: number, more = '') =>
  `<Placemark><name>${name}</name>${more}<Point><coordinates>${lon},48.86</coordinates></Point></Placemark>`;
const kml = (...marks: string[]) => importText('cafes.kml', `<kml><Document>${marks.join('')}</Document></kml>`);
const open = (...files: ReturnType<typeof importText>[]) => {
  const { baseStory, importedItems } = resolveImportedStory(localStoryBase(sample, new Date('2026-12-23T10:00:00Z')), true, files, true);
  return { story: baseStory!, model: deriveModel(baseStory!), importedItems };
};
const cafes = () => open(kml(placemark('Harbor cafe', 2.1, '<description>Ask for the lemon cake.</description>'), placemark('Old mill', 2.2), placemark('Bakery', 2.3)));
const trip = () => open(kml(placemark('Bakery', 2.3),
  placemark('Museum', 2.1, '<TimeStamp><when>2024-05-02</when></TimeStamp>'), placemark('Station', 2.2, '<TimeStamp><when>2024-05-01T08:00:00Z</when></TimeStamp>')));

const walk = importText('walk.gpx', `<gpx><trk><trkseg>${['08', '09', '10'].map((hour, i) =>
  `<trkpt lat="48.8${i}" lon="2.3"><time>2024-05-02T${hour}:00:00Z</time></trkpt>`).join('')}</trkseg></trk></gpx>`);

const bar = (model: AtlasModel, more: { active?: AtlasMemory; ms?: number; place?: { name: string; lat: number; lon: number } } = {}) => createElement(TimeMachine, {
  model, activeMemory: more.active ?? null, currentMs: more.ms ?? model.timeline.stopMs, playing: false, sunLighting: true,
  searchedPlace: more.place, onTogglePlay: none, onToggleSun: none, onScrub: none, onScrubEnd: none, onStep: none,
} as Parameters<typeof TimeMachine>[0]);

describe('a map on which nothing has a date', () => {
  it('lists its places in the order of the file, without a word about a date', () => {
    const { model, importedItems } = cafes();
    expect(model.memories.map((m) => [m.title, m.undated, m.whenDate, m.whenTime])).toEqual(
      ['Harbor cafe', 'Old mill', 'Bakery'].map((name) => [name, true, '', '']));
    expect(model.timeline.undated).toBe(true);
    expect(importedOverlayIds(importedItems, model)).toEqual([]);
    expect(model.memories.map((m) => memoryLine(m))).toEqual(['Pin · Ask for the lemon cake.', 'Pin', 'Pin']);
  });

  it('says so once, on the time bar, where Previous and Next go from place to place', () => {
    const { model } = cafes();
    const at = (active?: AtlasMemory) => {
      const html = renderToStaticMarkup(bar(model, { active }));
      const disabled = (name: string) => new RegExp(`<button[^>]*aria-label="${name}[^>]*disabled=""`).test(html);
      return [html.includes('No dates on this map'), disabled('Previous'), disabled('Next')];
    };
    const [first, second, third] = model.memories;
    expect([at(), at(first), at(second), at(third)]).toEqual([
      [true, expect.any(Boolean), false], [true, true, false], [true, false, false], [true, false, true]]);
    const html = renderToStaticMarkup(bar(model));
    expect(html).toContain('Previous and Next go from place to place');
    expect(html).not.toMatch(/20\d\d|Date unknown|\d:\d\d/);
    expect(renderToStaticMarkup(bar(open(kml(placemark('Bakery', 2.3))).model))).not.toMatch(/Single moment|Previous and Next/);
  });

  it('is gone through from the first place to the last', () => {
    const { model: { memories, timeline: { stopMs } } } = cafes();
    const step = (dir: 1 | -1, id?: string) => adjacentMemory(memories, stopMs, id ?? null, dir)?.title;
    expect([step(1), step(1, memories[0]!.id), step(1, memories[1]!.id)]).toEqual(['Harbor cafe', 'Old mill', 'Bakery']);
    expect([step(-1, memories[2]!.id), step(-1, memories[0]!.id)]).toEqual(['Old mill', 'Harbor cafe']);
  });
});

describe('a story whose own clock ends before its last places', () => {
  it('goes on to them with Next, as the arrow keys do', () => {
    const photo = (id: string, capturedAt: string) => ({
      id, kind: 'image' as const, uri: `https://example.test/${id}.jpg`, caption: id, capturedAt, location: { lat: 35.4, lon: -120.9 } });
    const model = deriveModel({ ...sample, timeline: { start: '2024-05-01T00:00:00Z', stop: '2024-05-03T23:59:59Z' },
      media: [photo('Bridge', '2024-05-01T18:00:00Z'), photo('Seals', '2024-05-03T19:00:00Z'), photo('Sunset', '2024-05-04T02:40:00Z')] });
    const off = (active: AtlasMemory) => ['Previous', 'Next'].map((name) => new RegExp(`<button[^>]*aria-label="${name}[^>]*disabled=""`)
      .test(renderToStaticMarkup(bar(model, { active, ms: active.timeMs }))));
    expect(model.memories.map((m) => [m.title, ...off(m)])).toEqual([['Bridge', true, false], ['Seals', false, false], ['Sunset', false, true]]);
    expect(adjacentMemory(model.memories, model.memories[1]!.timeMs, model.memories[1]!.id, 1)?.title).toBe('Sunset');
  });
});

describe('places without a date beside others that have one', () => {
  it('come last, and leave the clock to the others', () => {
    const { model } = trip();
    expect(model.memories.map((m) => [m.title, m.whenDate])).toEqual([['Station', 'May 1, 2024'], ['Museum', 'May 2, 2024'], ['Bakery', 'Date unknown']]);
    expect(latestLocated(model.memories)!.title).toBe('Museum');
    const { memories, timeline: { startMs, stopMs } } = model;
    expect([startMs, stopMs]).toEqual([memories[0]!.timeMs, memories[1]!.timeMs]);
    const stand = (more: Parameters<typeof bar>[1]) => renderToStaticMarkup(bar(model, more)).match(/aria-label="Jump to date · ([^"]*)"/)![1];
    expect(stand({ ms: stopMs })).toBe('May 2, 2024');
    // Only when somebody opens such a place does the bar speak of it.
    expect(stand({ ms: stopMs, active: memories[2] })).toBe('Date unknown');
  });

  it('are not hidden behind the last one that has a date', () => {
    const { model: { memories, timeline: { stopMs } } } = trip();
    const [, museum, bakery] = memories;
    expect(adjacentMemory(memories, stopMs, museum!.id, 1)).toBe(bakery);
    expect(adjacentMemory(memories, stopMs, bakery!.id, -1)).toBe(museum);
    const next = (active?: AtlasMemory) => /<button[^>]*aria-label="Next[^>]*disabled=""/.test(renderToStaticMarkup(bar(trip().model, { active, ms: stopMs })));
    expect([next(museum), next(bakery)]).toEqual([false, true]);
  });

  it('come after the end of the clock, the first one first', () => {
    const { model: { memories, timeline: { startMs, stopMs } } } = open(kml(placemark('Bakery', 2.3), placemark('Mill', 2.4),
      placemark('Station', 2.2, '<TimeStamp><when>2024-05-01T08:00:00Z</when></TimeStamp>')), walk);
    expect(stopMs).toBeGreaterThan(startMs);
    // The walk goes on after the station, and nothing is open.
    expect(memories.map((m) => m.title)).toEqual(['Station', 'Bakery', 'Mill']);
    expect(adjacentMemory(memories, stopMs, null, 1)?.title).toBe('Bakery');
    expect(adjacentMemory(memories, startMs, null, 1)?.title).toBe('Bakery');
    expect(adjacentMemory(memories, stopMs, null, -1)?.title).toBe('Station');
  });

  it('are reached at either end of a clock that only a walk has', () => {
    const { model } = open(kml(placemark('Bakery', 2.3), placemark('Mill', 2.4)), walk);
    const { startMs, stopMs } = model.timeline;
    const off = (ms: number) => ['Previous', 'Next'].map((name) =>
      new RegExp(`<button[^>]*aria-label="${name}[^>]*disabled=""`).test(renderToStaticMarkup(bar(model, { ms }))));
    expect([off(startMs)[1], off(stopMs)[1]]).toEqual([false, false]);
    expect([startMs, stopMs].map((ms) => adjacentMemory(model.memories, ms, null, 1)?.title)).toEqual(['Bakery', 'Bakery']);
  });

  it('keep the hours on the ruler when a track is all that has some', () => {
    const { model } = open(kml(placemark('Museum', 2.1, '<TimeStamp><when>2024-05-02</when></TimeStamp>')), walk);
    const { startMs, stopMs, recorded } = model.timeline;
    expect(recorded).toBe(true);
    const labels = rulerLabels(model.memories, startMs, stopMs, 600, undefined, 'Europe/Paris', recorded).map((mark) => mark.label);
    expect(labels[0]).toBe('10:00 AM GMT+2');
    expect(labels.at(-1)).toBe('May 2');
  });
});

describe('the card and the lists', () => {
  const journal = (memories: AtlasMemory[], story: Story) => mount(createElement(AtlasJournal, {
    story, memories, selected: null, sample: false, onSelect: none, onClose: none, onPlay: none, onMedia: none,
  })).page;

  it('say what a place is where nothing is known about the date', () => {
    const { model, story } = cafes();
    const text = words(journal(model.memories, story));
    expect(text).toContain('Harbor cafe Pin · Ask for the lemon cake.');
    expect(text).not.toMatch(/Date unknown|undefined|· *$/);
    const card = renderToStaticMarkup(createElement(MemoryInspector, { memory: model.memories[0]!, related: [], onClose: none, onSelect: none } as never));
    expect(card).toContain('Ask for the lemon cake.');
    expect(card).not.toContain('memory-time');
  });

  it('put the newest first and what has no date last', () => {
    const { model, story } = trip();
    const text = words(journal(model.memories, story));
    expect(text).toMatch(/Museum May 2, 2024.*Station May 1, 2024.*Bakery Date unknown/);
  });

  it('name what a photo without a date is', () => {
    expect(undatedLine({ itemType: 'photo', narrative: 'The first\nof many' })).toBe('Photo · The first');
    expect(undatedLine({ itemType: undefined, narrative: undefined })).toBe('Memory');
  });

  it('are stops of a scrapbook like the others', () => {
    const drawer = renderToStaticMarkup(createElement(ScrapbookDrawer, {
      open: true, entries: trip().model.memories, saveState: { s: 'idle' }, travel: [],
    } as never));
    expect(drawer.replace(/<[^>]*>/g, ' ')).toMatch(/Bakery\s+Date unknown/);
    expect(drawer).not.toContain('left out');
  });
});

describe('what a map keeps beside its memories', () => {
  it('is what has no name, and what is a shape', () => {
    const file = kml('<Placemark><Point><coordinates>2,48</coordinates></Point></Placemark>', placemark('Bakery', 2.3),
      '<Placemark><name>Canal</name><LineString><coordinates>2,48 2.1,48.1</coordinates></LineString></Placemark>');
    const { story, model, importedItems } = open(file);
    expect(model.memories.map((m) => m.title)).toEqual(['Bakery']);
    const rest = importedOverlayIds(importedItems, model);
    expect(filePlaces(story, rest).map(({ item }: { item: Item }) => item.type)).toEqual(['marker', 'line']);
  });
});
