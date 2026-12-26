import { createElement, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Story } from '@companion-atlas/story';
import { deriveModel, type AtlasMemory } from '../src/model/atlasModel.js';
import { TimeMachine } from '../src/ui/TimeMachine.js';
import { availableScales, anniversaries, timeWindow } from '../src/ui/timeWindow.js';
import { all, mount, settle, words } from './mount.js';

const day = 86_400_000;
const none = () => {};
afterEach(() => vi.unstubAllGlobals());

it('centers elapsed-time detail on the selected instant, clamped to the archive', () => {
  expect(timeWindow(5, 1005, 500, 200)).toEqual({ start: 400, stop: 600 });
  expect(timeWindow(5, 1005, 15, 200)).toEqual({ start: 5, stop: 205 });
  expect(timeWindow(5, 1005, 1004, 200)).toEqual({ start: 805, stop: 1005 });
  expect(timeWindow(5, 1005, 60, 0)).toEqual({ start: 5, stop: 1005 });
  expect(timeWindow(5, 5, 5, 60)).toEqual({ start: 5, stop: 5 });
  expect(availableScales(5 * day, true).map(c => c.ms)).toEqual([0, day]);
  expect(availableScales(1, false).map(c => c.ms)).toEqual([0]);
  expect(availableScales(400 * day, false).at(-1)?.ms).toBe(60_000);
});

it('offers exact anniversaries, without changing February 29 to February 28', () => {
  const dates = ['2016-02-29', '2017-02-28', '2020-02-29', '2020-03-01'];
  expect(anniversaries(dates, '2024-02-29')).toEqual(['2016-02-29', '2020-02-29']);
  expect(anniversaries(dates, '')).toEqual([]);
});

function history(overview = false) {
  const listener = { addEventListener: none, removeEventListener: none };
  vi.stubGlobal('window', listener);
  vi.stubGlobal('document', listener);
  vi.stubGlobal('ResizeObserver', class { observe = none; disconnect = none; });
  // The second stop belongs to the evening of June 18 in Los Angeles.
  const times = ['2019-06-18T17:30:00Z', '2019-06-19T05:15:00Z', '2019-06-19T08:00:00Z', '2021-06-18T18:00:00Z'];
  const model = deriveModel({ schema: 'companion.atlas/story@1', id: 'local-imports', title: 'Two summers', scenes: [],
    items: times.map((time, i) => ({ id: String(i), type: 'marker', title: 'Stop ' + i, time, position: { lat: 34, lon: -118 } })),
  } as Story);
  if (overview) model.timeline.timeZone = undefined;
  const play = vi.fn<(list: AtlasMemory[], title: string) => void>();
  const seek = vi.fn();
  const beats = times.map(Date.parse);
  const { page, unmount } = mount(createElement(() => {
    const [currentMs, setCurrent] = useState(beats[0]!);
    return createElement(TimeMachine, {
      model, beats, currentMs, activeMemory: overview ? null : model.memories[0]!, playing: false, sunLighting: true,
      onPlayDay: play, onTogglePlay: none, onToggleSun: none, onScrub: setCurrent, onScrubEnd: seek,
      onStep: () => setCurrent(beats[2]!),
    });
  }), () => ({ closest: () => null, querySelector: () => null }));
  const part = (type: string, name: string) => all(page, type).find(n => n.props.className === name || n.props['aria-label'] === name)!;
  return { part, play, seek, beats, unmount };
}

it('relives only the selected day in the reference zone, from first to last', async () => {
  const { part, play, unmount } = history();
  part('button', 'time-date').props.onClick();
  await settle();
  expect(words(part('div', 'jump-list'))).toContain('Stop 1');
  expect(words(part('div', 'jump-list'))).not.toContain('Stop 2');
  part('button', 'Jun 18, 2021').props.onClick();
  await settle();
  expect(words(part('div', 'jump-list'))).toContain('Stop 3');
  expect(part('button', 'jump-replay')).toBeUndefined();
  part('button', 'Jun 18, 2019').props.onClick();
  await settle();
  part('button', 'jump-replay').props.onClick();
  expect(play.mock.calls[0]?.[0].map(m => m.title)).toEqual(['Stop 0', 'Stop 1']);
  expect(play.mock.calls[0]?.[1]).toBe('Jun 18, 2019');
  unmount();
});

it('switches from equal beats to real minutes, follows a step off the ruler and resets to the whole story', async () => {
  const { part, seek, beats, unmount } = history();
  const slider = () => part('div', 'time-ruler').props;
  const key = (key: string) => slider().onKeyDown({ key, preventDefault: none, stopPropagation: none });
  part('select', 'Timeline zoom').props.onChange({ target: { value: '600000' } });
  await settle();
  expect(slider()['aria-valuemax']).toBe(beats[0]! + 600_000);
  key('PageUp');
  expect(seek).toHaveBeenCalledWith(beats[0]! + 60_000);
  part('button', 'Next memory').props.onClick();
  await settle();
  expect(slider()['aria-valuemin']).toBe(beats[2]! - 300_000);
  key('0');
  await settle();
  expect(slider()['aria-valuemin']).toBe(beats[0]);
  expect(slider()['aria-valuemax']).toBe(beats[3]);
  unmount();
});


it('offers the clock of the current stop on a multi-zone overview', async () => {
  const { part, unmount } = history(true);
  part('button', 'time-date').props.onClick();
  await settle();
  expect(words(part('button', 'jump-zone'))).toContain('America/Los_Angeles');
  expect(words(part('div', 'jump-list'))).not.toContain('Stop 1');
  part('button', 'jump-zone').props.onClick();
  await settle();
  expect(words(part('div', 'jump-list'))).toContain('Stop 1');
  expect(words(part('div', 'jump-list'))).not.toContain('Stop 2');
  unmount();
});
