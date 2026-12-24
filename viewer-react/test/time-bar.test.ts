/** Android draws words up to twice as large. The time bar grows with them, and keeps its labels apart. */
import { readFileSync } from 'node:fs';
import { createElement, useLayoutEffect, useRef } from 'react';
import type { Story } from '@companion-atlas/story';
import { afterEach, expect, it, vi } from 'vitest';
import { deriveModel } from '../src/model/atlasModel.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { all, mount, words, type Node } from './mount.js';

afterEach(() => vi.unstubAllGlobals());

const story = JSON.parse(readFileSync(new URL('../public/stories/sample-pacific-journey.json', import.meta.url), 'utf8')) as Story;
const model = deriveModel(story);
const none = () => {};

/** The bar in a page that is `width` wide and draws a label `text` high. */
function bar({ width, text, height }: { width: number; text: number; height: number }) {
  const style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  const watchers: (() => void)[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(changed: () => void) { watchers.push(changed); }
    observe = none;
    disconnect = none;
  });
  const { page, unmount } = mount(createElement(() => {
    const main = useRef<Node>(null);
    // What a browser would answer, before the bar asks.
    useLayoutEffect(() => {
      for (const node of all(main.current!, 'div')) Object.assign(node, {
        closest: () => ({ style }),
        getBoundingClientRect: () => ({ width, height }),
        querySelector: () => ({ getBoundingClientRect: () => ({ height: text }) }),
      });
    }, []);
    return createElement('main', { ref: main as never }, createElement(TimeMachine, {
      model, activeMemory: null, currentMs: model.timeline.startMs, playing: false, sunLighting: true,
      onTogglePlay: none, onToggleSun: none, onScrub: none, onScrubEnd: none, onStep: none,
    }));
  }));
  for (const changed of watchers) changed();
  const labels = () => all(page, 'span').filter((span) => span.props.className === 'time-tick').map(words);
  return { labels, style, unmount, settle: () => new Promise((resolve) => { setTimeout(resolve, 20); }) };
}

it('tells the page how tall it is, for as long as it is there', () => {
  const { style, unmount } = bar({ width: 300, text: 23, height: 141.2 });
  expect(style.setProperty).toHaveBeenCalledWith('--atlas-deck-height', '142px');
  expect(style.removeProperty).not.toHaveBeenCalled();
  unmount();
  expect(style.removeProperty).toHaveBeenCalledWith('--atlas-deck-height');
});

it('leaves out a label that large words would push into the next', async () => {
  const usual = bar({ width: 300, text: 11.5, height: 96 });
  await usual.settle();
  expect(usual.labels()).toEqual(['8:00 AM UTC', '8:35 AM', '9:10 AM']);
  const large = bar({ width: 300, text: 23, height: 141 });
  await large.settle();
  expect(large.labels()).toEqual(['8:00 AM', '9:10 AM']);
});

it('has a place without an hour under its own day, whichever place is open', async () => {
  const pin = (id: string, time: string, lat: number, lon: number) => ({ id, type: 'marker' as const, title: id, time, position: { lat, lon } });
  const map = deriveModel({ schema: 'companion.atlas/story@1', id: 'local-imports', title: 'Trip', scenes: [], items: [
    pin('Gate', '2024-05-01', 37.8, -122.4), pin('Forum', '2024-05-02', 41.9, 12.5), pin('Market', '2024-05-03', 35.7, 139.8)] } as Story);
  const listener = { addEventListener: none, removeEventListener: none };
  vi.stubGlobal('ResizeObserver', class { observe = none; disconnect = none; });
  vi.stubGlobal('window', listener);
  vi.stubGlobal('document', listener);
  const { page, unmount } = mount(createElement(() => {
    const main = useRef<Node>(null);
    useLayoutEffect(() => { for (const type of ['div', 'h2']) for (const node of all(main.current!, type)) Object.assign(node, { closest: () => null, querySelector: () => null }); });
    return createElement('main', { ref: main as never }, createElement(TimeMachine, {
      model: map, activeMemory: map.memories[0]!, currentMs: map.timeline.startMs, playing: false, sunLighting: false,
      onTogglePlay: none, onToggleSun: none, onScrub: none, onScrubEnd: none, onStep: none,
    }));
  }));
  const part = (type: string, name: string) => all(page, type).find((node) => node.props.className === name || node.props['aria-label'] === name)!;
  part('div', 'time-ruler').props.onPointerMove({ clientX: 600, pointerId: 1, pointerType: 'mouse', currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 600 }) } });
  await vi.waitFor(() => expect(words(part('div', 'time-preview'))).toMatch(/^Market May 3, 2024 +· +Time estimated/));
  part('button', 'time-date').props.onClick();
  await vi.waitFor(() => expect(words(part('button', 'Last moment'))).toBe('May 3, 2024'));
  part('button', 'Next day with memories').props.onClick();
  await vi.waitFor(() => expect(words(part('div', 'jump-list'))).toMatch(/^Forum Time estimated +· +May 2, 2024$/));
  unmount();
});
