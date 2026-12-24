import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { kmlToStory, loadStory, storyToKml, type Item } from '@companion-atlas/story';
import { importText } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { activeMemoryAt, deriveModel, placeSummaries } from '../src/model/atlasModel.js';
import { matchesMemory, terms } from '../src/model/browse.js';
import { localStoryBase } from '../src/story/localStory.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { rulerLabels } from '../src/ui/timeScale.js';

const CITIES = { 'San Francisco': [37.77, -122.42], Rio: [-22.95, -43.2], London: [51.5, -0.12], Tokyo: [35.68, 139.76], Auckland: [-36.85, 174.76] };
const mapOf = (items: Item[], more: object = {}) =>
  loadStory({ schema: 'companion.atlas/story@1', id: 'local-imports', title: 'My map', createdAt: '2026-01-01T00:00:00Z', items, scenes: [], ...more });
const pin = (id: string, time: Item['time'], [lat, lon]: number[] = CITIES.London): Item =>
  ({ id, title: id, type: 'marker', time, position: { lat: lat!, lon: lon! } });
const cards = (story: Parameters<typeof deriveModel>[0]) =>
  deriveModel(story).memories.map((m) => `${m.title}: ${[m.whenDate, m.whenTime].filter(Boolean).join(' · ')}`);

describe('a date without an hour', () => {
  it('is that day at every place, and says nothing about the hour', () => {
    const everywhere = (time: string) => cards(mapOf(Object.entries(CITIES).map(([name, at]) => pin(name, time, at)))).sort();
    const as = (words: string) => Object.keys(CITIES).sort().map((name) => `${name}: ${words}`);
    expect(everywhere('2024-05-01')).toEqual(as('May 1, 2024'));
    expect(everywhere('2024-05')).toEqual(as('May 2024'));
    expect(everywhere('2024')).toEqual(as('2024'));
  });

  it('gets none from the time bar, although the clock stands at one', () => {
    const model = deriveModel(mapOf([pin('Gate', '2024-05-01', CITIES['San Francisco']), pin('Pier', '2024-05-03T19:00:00Z', CITIES['San Francisco'])]));
    const none = () => {};
    const readout = (open: boolean) => model.memories.map((memory) => renderToStaticMarkup(createElement(TimeMachine, {
      model, activeMemory: open ? memory : null, currentMs: memory.timeMs, playing: false, sunLighting: false,
      onTogglePlay: none, onToggleSun: none, onScrub: none, onScrubEnd: none, onStep: none,
    })).match(/class="time-stamp">(.*?)<\/span><svg/)![1]!.replace(/<[^>]*>/g, ' ').trim());
    for (const open of [true, false]) expect(readout(open)).toEqual(['May 1, 2024', 'May 3, 2024  12:00 PM PDT']);
  });

  it('has the date of its place on the time bar, also outside the clock of the story', () => {
    const timeline = { start: '2026-08-01T00:00:00Z', stop: '2026-08-03T23:59:59Z' };
    const model = deriveModel(mapOf([
      pin('Before', '2026-07-20'), pin('Within', '2026-08-02T11:00:00Z'), pin('After', '2026-08-20T11:00:00Z'),
    ], { timeline }));
    const none = () => {};
    expect(model.memories.map((memory) => renderToStaticMarkup(createElement(TimeMachine, {
      model, activeMemory: memory, currentMs: memory.timeMs, playing: false, sunLighting: false,
      onTogglePlay: none, onToggleSun: none, onScrub: none, onScrubEnd: none, onStep: none,
    })).match(/class="time-stamp">(.*?)<\/span><svg/)![1]!.replace(/<[^>]*>/g, ' ').trim()))
      .toEqual(['Jul 20, 2026', 'Aug 2, 2026  12:00 PM GMT+1', 'Aug 20, 2026  12:00 PM GMT+1']);
  });

  it('is still what it was after a trip through a KML file', () => {
    const times = ['2024-05-01', '2024-05', '2024', '0079-08-24', '-000044-03-15', '2024-05-01T10:00:00Z'];
    const map = mapOf(times.map((time) => pin(time, time, CITIES['San Francisco'])));
    const kml = storyToKml(map);
    expect(kml).toContain('<when>2024-05-01</when>');
    expect(cards(kmlToStory(kml))).toEqual(cards(map));
  });

  it('keeps the places of one day in the order of their file', () => {
    const walk = ['Station', 'Museum', 'Dinner'].map((name, i) => pin(name, '2024-05-01', [48.85, 2.34 + i]));
    expect(deriveModel(mapOf(walk)).memories.map((m) => m.title)).toEqual(['Station', 'Museum', 'Dinner']);
  });

  it('is still its own where the clock of the story ends before it', () => {
    const timeline = { start: '2024-05-01T00:00:00Z', stop: '2024-05-03T00:00:00Z' };
    expect(cards(mapOf([pin('Dinner', '2024-05-03T18:00:00Z'), pin('Train home', '2024-05-04T07:30:00Z'), pin('Reunion', '2024-06')], { timeline })))
      .toEqual(['Dinner: May 3, 2024 · 7:00 PM', 'Train home: May 4, 2024 · 8:30 AM', 'Reunion: Jun 2024']);
  });

  it('is found by the day on its card, and so is a time', () => {
    const [day, evening] = deriveModel(mapOf([
      pin('Bridge', '2024-05-01', CITIES['San Francisco']), pin('Dinner', '2024-05-18T03:00:00Z', CITIES['San Francisco']),
    ])).memories;
    expect(matchesMemory(day!, terms('2024-05-01'))).toBe(true);
    expect(matchesMemory(evening!, terms('May 17'))).toBe(true);
    expect(matchesMemory(evening!, terms('2024-05-17'))).toBe(true);
    expect(matchesMemory(evening!, terms('2024-05-18'))).toBe(false);
    const [beyond] = deriveModel(mapOf([pin('East of the date line', '2024-05-01T13:30:00Z', [0, 190])])).memories;
    expect([beyond!.whenDate, beyond!.day]).toEqual(['May 2, 2024', '2024-05-02']);
  });

  it('lies within the time of the map, also where a story ends on it', () => {
    const { memories, timeline } = deriveModel(mapOf(
      [pin('First', '2024-05-01', CITIES.Tokyo), pin('Last', '2024-05-09', CITIES.Rio)], { timeline: { start: '2024-05-01', stop: '2024-05-09' } }));
    expect([timeline.startMs, timeline.stopMs]).toEqual([memories[0]!.timeMs, memories[1]!.timeMs]);
  });
});

describe('dates long ago', () => {
  const ages = `<kml><Document>${[['Pompeii', '0079-08-24', '14.48,40.75'], ['Hastings', '1066-10-14', '0.49,50.91'], ['Summer', '2024-07-04T10:00:00Z', '12.5,41.9']]
    .map(([name, when, at]) => `<Placemark><name>${name}</name><TimeStamp><when>${when}</when></TimeStamp><Point><coordinates>${at}</coordinates></Point></Placemark>`).join('')}</Document></kml>`;

  it('have their year in the list and on the time bar', () => {
    const story = resolveImportedStory(localStoryBase(mapOf([])), true, [importText('ages.kml', ages)], true).baseStory!;
    expect(cards(story)).toEqual(['Pompeii: Aug 24, 79', 'Hastings: Oct 14, 1066', 'Summer: Jul 4, 2024 · 12:00 PM']);
    const { memories, timeline: { startMs, stopMs, ticks } } = deriveModel(story);
    expect(rulerLabels(memories, startMs, stopMs, 600, undefined, 'Europe/Rome').map((mark) => mark.label)).toEqual(['79', '1066', '2024']);
    expect(ticks[0]!.label).toBe('Aug 79');
  });

  it('go back before the year 1', () => {
    expect(cards(mapOf([pin('Ides', '-0044-03-15'), pin('Now', '2024-05-01T10:00:00Z')]))).toEqual(
      ['Ides: Mar 15, 45 BC', 'Now: May 1, 2024 · 11:00 AM']);
  });

  it('do not move the clock where a program wrote one for "no date"', () => {
    const { memories, timeline } = deriveModel(mapOf([pin('Harbor', '0001-01-01T00:00:00Z'), pin('Dinner', '2024-05-01T10:00:00Z')],
      { timeline: { start: '0001-01-01T00:00:00Z', stop: '2024-05-01T10:00:00Z' } }));
    expect(memories.map((m) => [m.title, m.whenDate])).toEqual([['Dinner', 'May 1, 2024'], ['Harbor', 'Date unknown']]);
    expect([timeline.startMs, timeline.stopMs]).toEqual([memories[0]!.timeMs, memories[0]!.timeMs]);
  });
});

describe('a photo without a date', () => {
  const photo = (id: string, capturedAt?: string) =>
    ({ id, kind: 'image', uri: `https://example.test/${id}.jpg`, caption: id, capturedAt, location: { lat: 41.9, lon: 12.5 }, locationName: 'Rome' });

  it('has its pin and its card, after everything that has a date', () => {
    const { memories, timeline } = deriveModel(mapOf([], {
      media: [photo('dated', '2024-05-01T10:00:00Z'), photo('zero', '0001-01-01T00:00:00Z'), photo('none')],
    }));
    expect(memories.map((m) => [m.id, m.whenDate, m.whenTime, m.media?.url])).toEqual([
      ['dated', 'May 1, 2024', '12:00 PM', 'https://example.test/dated.jpg'],
      ['zero', 'Date unknown', '', 'https://example.test/zero.jpg'],
      ['none', 'Date unknown', '', 'https://example.test/none.jpg'],
    ]);
    expect(activeMemoryAt(memories, timeline.stopMs)?.id).toBe('dated');
  });

  it('is not where playback begins, and no first visit to its place', () => {
    const media = [photo('none'), { ...photo('May', '2024-05-01T10:00:00Z'), locationName: 'Paris' }, photo('June', '2024-06-01T10:00:00Z'), photo('July', '2024-07-01T10:00:00Z')];
    const saved = { id: 'atlas-scene-1', title: 'Saved', time: '2024-05-01T10:00:00Z', camera: { location: { lat: 41.9, lon: 12.5 } }, mediaIds: ['May'] };
    const { memories, timeline } = deriveModel(mapOf([], { media, scenes: [saved] }));
    expect(memories.map((m) => m.id)).toEqual(['atlas-scene-1', 'June', 'July', 'none']);
    expect(activeMemoryAt(memories, timeline.startMs)?.id).toBe('atlas-scene-1');
    const visits = (of: typeof memories) => placeSummaries(of).filter((place) => place.name === 'Rome')
      .map(({ visits, firstMs, lastMs }) => [visits, firstMs, lastMs]);
    expect(visits(memories)).toEqual([[3, Date.parse('2024-06-01T10:00:00Z'), Date.parse('2024-07-01T10:00:00Z')]]);
    expect(visits(memories.slice(-1))).toEqual([[1, Infinity, -Infinity]]);
  });

  it('is a memory after an upload, unless it is on the map with the scene that shows it', () => {
    const position = { lat: 41.9, lon: 12.5 };
    const upload = { id: 'upload-a.jpg', type: 'photo', title: 'a.jpg', position, media: { url: 'https://example.test/a.jpg' } } as Item;
    const listed = (...scenes: object[]) => deriveModel(mapOf([upload], { scenes })).memories.map((m) => [m.id, m.media?.url]);
    expect(listed()).toEqual([['upload-a.jpg', 'https://example.test/a.jpg']]);
    const scene = { id: 'atlas-scene-1', title: 'Saved', mediaIds: ['upload-a.jpg'], camera: { ...position, height: 900 } };
    expect(listed(scene)).toEqual([['atlas-scene-1', 'https://example.test/a.jpg']]);
  });
});
