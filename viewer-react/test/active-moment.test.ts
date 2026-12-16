import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Story } from '@companion-atlas/story';

import { activeMemoryAt, deriveModel } from '../src/model/atlasModel.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';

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
});
