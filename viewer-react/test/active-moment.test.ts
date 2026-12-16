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
    expect(activeMemoryAt(model.memories, between)?.title).toBe('North Atlantic Checkpoint');
    expect(activeMemoryAt([...model.memories].reverse(), between)?.title).toBe('North Atlantic Checkpoint');
    expect(activeMemoryAt(model.memories, Date.parse('2026-03-14T08:35:00Z'))?.title).toBe('Equatorial Corridor');
    expect(activeMemoryAt(model.memories, Date.parse('2026-03-14T07:00:00Z'))?.title).toBe('North Atlantic Checkpoint');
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
