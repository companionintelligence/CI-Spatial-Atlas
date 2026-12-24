import type { Story } from '@companion-atlas/story';
import { createElement, useLayoutEffect, useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activeMemoryAt, deriveModel } from '../src/model/atlasModel.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { all, mount, words, type Node } from './mount.js';

type Row = [title: string, time: string, lat: number, lon: number];
const none = () => {};
afterEach(() => vi.unstubAllGlobals());

/** The date panel of a map that stands at its first place. `go` tells which place its button opens. */
async function panel(rows: Row[]) {
  const listener = { addEventListener: none, removeEventListener: none };
  vi.stubGlobal('ResizeObserver', class { observe = none; disconnect = none; });
  vi.stubGlobal('window', listener);
  vi.stubGlobal('document', listener);
  const items = rows.map(([title, time, lat, lon], i) => ({ id: `p${i}`, type: 'marker', title, time, position: { lat, lon } }));
  const model = deriveModel({ schema: 'companion.atlas/story@1', id: 'trip', title: 'Trip', scenes: [], items } as unknown as Story);
  let to = NaN;
  const { page, unmount } = mount(createElement(() => {
    const main = useRef<Node>(null);
    useLayoutEffect(() => {
      for (const type of ['div', 'h2']) for (const node of all(main.current!, type)) Object.assign(node, { closest: () => null, querySelector: () => null });
    });
    return createElement('main', { ref: main as never }, createElement(TimeMachine, {
      model, activeMemory: model.memories[0]!, currentMs: model.timeline.startMs, playing: false, sunLighting: false,
      onTogglePlay: none, onToggleSun: none, onScrub: (ms: number) => { to = ms; }, onScrubEnd: none, onStep: none,
      onInspect: (memory) => { to = memory.timeMs; },
    }));
  }));
  const settle = () => new Promise((resolve) => { setTimeout(resolve, 20); });
  const part = (type: string, name: string) =>
    all(page, type).find(({ props }) => [props.className, props['aria-label'], props.type].includes(name))!;
  part('button', 'time-date').props.onClick();
  await settle();
  return {
    unmount,
    day: () => part('input', 'date').props.value as string,
    listed: () => words(part('div', 'jump-list')),
    choose: async (value: string) => { part('input', 'date').props.onChange({ target: { value } }); await settle(); },
    otherClock: async () => { part('button', 'jump-zone').props.onClick(); await settle(); },
    go: () => {
      if (part('button', 'submit').props.disabled) return 'nothing';
      to = NaN;
      all(page, 'form')[0]!.props.onSubmit({ preventDefault: none });
      return activeMemoryAt(model.memories, to)?.title;
    },
  };
}

/** What the panel lists and opens for each day. */
async function chosen(rows: Row[], days: string[]) {
  const told: string[] = [];
  for (const date of days) {
    const { choose, listed, go, unmount } = await panel(rows);
    await choose(date);
    told.push(`${date}: ${listed()} -> ${go()}`);
    unmount();
  }
  return told;
}

describe('the date panel on the clock of a place far away', () => {
  const TOKYO: Row[] = [
    ['Airport', '2024-05-01T17:00:00Z', 37.62, -122.38],
    ['Asakusa', '2024-05-05', 35.71, 139.8],
    ['Ueno', '2024-05-06', 35.71, 139.77],
    ['Home', '2024-05-10T17:00:00Z', 37.62, -122.38],
    ['Last temple', '2024-05-12', 35.71, 139.8],
  ];

  it('opens the place of the chosen day, and not that of the day after', async () => {
    expect(await chosen(TOKYO, ['2024-05-05', '2024-05-06', '2024-05-10', '2024-05-12'])).toEqual([
      '2024-05-05: Asakusa May 5, 2024 -> Asakusa',
      '2024-05-06: Ueno May 6, 2024 -> Ueno',
      '2024-05-10: Home 10:00 AM · May 10, 2024 -> Home',
      '2024-05-12: Last temple May 12, 2024 -> Last temple',
    ]);
  });

  it('does so in the other direction as well', async () => {
    expect(await chosen([
      ['Shibuya', '2024-06-01T03:00:00Z', 35.66, 139.7],
      ['Big Sur', '2024-06-04', 36.27, -121.81],
      ['Carmel', '2024-06-05', 36.55, -121.92],
      ['Haneda', '2024-06-09T03:00:00Z', 35.55, 139.78],
    ], ['2024-06-04', '2024-06-05', '2024-06-09'])).toEqual([
      '2024-06-04: Big Sur Jun 4, 2024 -> Big Sur',
      '2024-06-05: Carmel Jun 5, 2024 -> Carmel',
      '2024-06-09: Haneda 12:00 PM · Jun 9, 2024 -> Haneda',
    ]);
  });

  it('stays at the chosen place when the clock changes', async () => {
    const { choose, otherClock, day, go, unmount } = await panel(TOKYO);
    await choose('2024-05-05');
    await otherClock();
    expect([day(), go()]).toEqual(['2024-05-05', 'Asakusa']);
    unmount();
  });
});
