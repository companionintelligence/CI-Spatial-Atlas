import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Story } from '@companion-atlas/story';

import { activeMemoryAt, deriveModel } from '../src/model/atlasModel.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { PlaceChip } from '../src/ui/Overlays.js';

const story = JSON.parse(readFileSync(new URL('../public/stories/sample-pacific-journey.json', import.meta.url), 'utf8')) as Story;
const model = deriveModel(story);

describe('the active story moment', () => {
  it('keeps the last reached memory active until the next event, even when the next is closer', () => {
    const between = Date.parse('2026-03-14T08:26:00Z');
    expect(activeMemoryAt(model.memories, between)?.title).toBe('First light in Reykjavík');
    expect(activeMemoryAt([...model.memories].reverse(), between)?.title).toBe('First light in Reykjavík');
    expect(activeMemoryAt(model.memories, Date.parse('2026-03-14T08:35:00Z'))?.title).toBe('Accra’s fishing harbor');
    expect(activeMemoryAt(model.memories, Date.parse('2026-03-14T07:00:00Z'))?.title).toBe('First light in Reykjavík');
  });

  it('holds the last visited stop while travelling backwards', () => {
    const between = Date.parse('2026-03-14T08:57:00Z');
    expect(activeMemoryAt(model.memories, between, true)?.id).toBe('scene-singapore');
    expect(activeMemoryAt(model.memories, model.memories[1]!.timeMs, true)?.id).toBe('scene-accra');
    expect(activeMemoryAt(model.memories, model.timeline.startMs, true)?.id).toBe('scene-reykjavik');
  });

  it('labels the ruler and active instant in the historical zone at the visit', () => {
    expect(model.timeline.ticks[0]?.label).toBe('8:00 AM UTC');
    const atMs = Date.parse('2026-03-14T08:26:00Z');
    const activeMemory = activeMemoryAt(model.memories, atMs);
    const markup = renderToStaticMarkup(createElement(TimeMachine, {
      model,
      activeMemory,
      currentMs: atMs,
      playing: false,
      sunLighting: true,
      onTogglePlay: () => {},
      onToggleSun: () => {},
      onScrub: () => {},
      onScrubEnd: () => {},
      onStep: () => {},
    }));
    expect(markup).toContain('8:00 AM GMT');
    expect(markup).toContain('8:26 AM GMT');
    expect(markup).not.toContain('solar');
    expect(markup).toContain('Reykjavík');
    expect(markup).not.toContain('over Accra');
  });

  it('keeps local time over the whole map when every stop shares a time zone', () => {
    const noop = () => {};
    const clock = (stops: [string, number, number][]) => {
      const walk = deriveModel({
        schema: story.schema, id: 'walk', title: 'A walk', scenes: [],
        items: stops.map(([title, lat, lon], i) => ({ id: title, type: 'marker', title, position: { lat, lon }, time: `2026-05-16T1${6 + i}:10:00Z` })),
      });
      return renderToStaticMarkup(createElement(TimeMachine, {
        model: walk, activeMemory: null, currentMs: walk.timeline.startMs, playing: false, sunLighting: true,
        onTogglePlay: noop, onToggleSun: noop, onScrub: noop, onScrubEnd: noop, onStep: noop,
      }));
    };
    const walk = clock([['Lands End', 37.7801, -122.5117], ['Marina Green', 37.8064, -122.4375]]);
    expect(walk).toContain('9:10 AM');
    expect(walk).toContain('PDT');
    expect(walk).not.toContain('UTC');
    expect(clock([['Lands End', 37.7801, -122.5117], ['Reykjavík', 64.147, -21.941]])).toContain('4:10 PM UTC');
  });

  it('knows the time zone of a recording without any place in it', () => {
    const zone = (lon: number) => deriveModel({
      schema: story.schema, id: 'ride', title: 'A ride', scenes: [], items: [{ id: 't', type: 'track', path: [
        { lat: 37.78, lon: -122.51, time: '2026-05-16T16:10:00Z' }, { lat: 37.8, lon, time: '2026-05-16T20:40:00Z' },
      ] }],
    }).timeline.timeZone;
    expect(zone(-122.43)).toBe('America/Los_Angeles');
    expect(zone(-104.9)).toBeUndefined();
  });

  it('shows a searched destination and its historical civil time', () => {
    const atMs = Date.parse('2026-03-14T08:26:00Z');
    const activeMemory = activeMemoryAt(model.memories, atMs);
    const searchedPlace = { label: 'Berlin, Germany', lat: 52.52, lon: 13.405 };
    const noop = () => {};
    const chip = renderToStaticMarkup(createElement(PlaceChip, { memory: activeMemory, searchedPlace }));
    const timeline = renderToStaticMarkup(createElement(TimeMachine, {
      model, activeMemory, searchedPlace, currentMs: atMs, playing: false, sunLighting: true,
      onTogglePlay: noop, onToggleSun: noop, onScrub: noop, onScrubEnd: noop, onStep: noop,
    }));

    expect(chip).toContain('Berlin, Germany');
    expect(chip).toContain('52.5200°N 13.4050°E');
    expect(chip).not.toContain('Reykjavík');
    expect(timeline).toContain('Berlin, Germany');
    expect(timeline).toContain('9:26 AM GMT+1');
    expect(timeline).not.toContain('Reykjavík');
  });
});

describe('return visits', () => {
  const repeated = structuredClone(story);
  const [first, second] = repeated.media!;
  second!.location = first!.location;
  second!.people = ['friend'];
  repeated.scenes[1]!.camera!.location = repeated.scenes[0]!.camera!.location;
  for (const authored of [true, false]) {
    it(`uses the photo from the right visit for ${authored ? 'scenes' : 'a history feed'}`, () => {
      const visits = deriveModel({ ...repeated, scenes: authored ? repeated.scenes : [] }).memories;
      expect(visits[0]?.media?.url).toBe(first!.uri);
      expect(visits[0]?.people).toBeUndefined();
      expect(visits[1]?.media?.url).toBe(second!.uri);
      expect(visits[1]?.people).toEqual(['friend']);
    });
  }
});
