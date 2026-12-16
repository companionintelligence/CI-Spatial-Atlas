import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Story } from '@companion-atlas/story';

import { activeMemoryAt, deriveModel, solarLocal } from '../src/model/atlasModel.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { PlaceChip } from '../src/ui/Overlays.js';

const story = JSON.parse(readFileSync(new URL('../public/stories/sample-pacific-journey.json', import.meta.url), 'utf8')) as Story;
const model = deriveModel(story);

describe('the active story moment', () => {
  it('keeps the last reached memory active until the next event, even when the next is closer', () => {
    const between = Date.parse('2026-03-14T08:26:00Z');
    expect(activeMemoryAt(model.memories, between)?.title).toBe('First light in Reykjavík');
    expect(activeMemoryAt([...model.memories].reverse(), between)?.title).toBe('First light in Reykjavík');
    expect(activeMemoryAt(model.memories, Date.parse('2026-03-14T08:35:00Z'))?.title).toBe('Accra’s fishing harbour');
    expect(activeMemoryAt(model.memories, Date.parse('2026-03-14T07:00:00Z'))?.title).toBe('First light in Reykjavík');
  });

  it('holds the last visited stop while travelling backwards', () => {
    const between = Date.parse('2026-03-14T08:57:00Z');
    expect(activeMemoryAt(model.memories, between, true)?.id).toBe('scene-singapore');
    expect(activeMemoryAt(model.memories, model.memories[1]!.timeMs, true)?.id).toBe('scene-accra');
    expect(activeMemoryAt(model.memories, model.timeline.startMs, true)?.id).toBe('scene-reykjavik');
  });

  it('labels a stable UTC axis and a place-specific solar readout', () => {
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
    expect(markup).toContain('8:00 AM UTC');
    expect(markup).toContain('solar');
    expect(markup).toContain('Reykjavík');
    expect(markup).not.toContain('over Accra');
  });

  it('shows a searched destination and its solar time instead of the old memory place', () => {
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
    expect(timeline).toContain(solarLocal(atMs, searchedPlace.lon).whenTime);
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
