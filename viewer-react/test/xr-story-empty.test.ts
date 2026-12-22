/** A map that a headset can show nothing of: notes and pins without a date have no place in VR. */
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { STORY_SCHEMA_ID, type Story } from '@companion-atlas/story';
import { useXRStory, type XRStory } from '../src/renderers/xr/useXRStory.js';
import { mount } from './mount.js';

const loaded = vi.hoisted(() => ({ source: 'story', handoff: null as unknown }));
const story = (over: Partial<Story>): Story => ({ schema: STORY_SCHEMA_ID, id: 'local-imports', title: 'My map', scenes: [], ...over });
const SAMPLE = story({ id: 'world-postcards', items: [{ id: 'pier', type: 'marker', time: '2026-05-01T10:00:00Z', position: { lat: 1, lon: 2 } }] });
let base = SAMPLE;

vi.mock('../src/story/useStory.js', () => ({
  useStory: () => ({ story: base, error: null, loading: false, source: loaded.source, isSample: loaded.source === 'story', memory: null }),
}));
vi.mock('../src/story/localHandoff.js', () => ({ readLocalHandoff: async () => loaded.handoff, localHandoffScope: () => null }));
vi.mock('../src/story/usePlaces.js', () => ({ usePlaces: () => ({ places: [] }) }));

async function view(from: { source?: string; story?: Story; handoff?: Story }) {
  vi.stubGlobal('window', { location: { search: '' } });
  loaded.source = from.source ?? 'story';
  loaded.handoff = from.handoff ?? null;
  base = from.story ?? SAMPLE;
  let seen!: XRStory;
  const { unmount } = mount(createElement(() => { seen = useXRStory(); return null; }));
  await vi.waitFor(() => expect(seen.status).not.toBe('loading'));
  unmount();
  vi.unstubAllGlobals();
  return seen;
}

const note = { id: 'n', type: 'note', text: 'Lunch', position: { lat: 1, lon: 2 } } as unknown as NonNullable<Story['items']>[number];

it('says so for a map with notes only, and does not call it a Memory', async () => {
  expect(await view({ handoff: story({ items: [note] }) })).toEqual({ status: 'empty', memory: false });
  expect(await view({ source: 'memory', story: story({ id: 'companion-memory' }) })).toEqual({ status: 'empty', memory: true });
});

it('opens a map with a stop, or with only a line', async () => {
  expect((await view({})).status).toBe('ready');
  const line = { id: 'l', type: 'line', positions: [{ lat: 1, lon: 2 }, { lat: 2, lon: 3 }] } as unknown as typeof note;
  expect((await view({ handoff: story({ items: [note, line] }) })).status).toBe('ready');
  const scene = { id: 's', title: 'From the pier', camera: { lat: 1, lon: 2, height: 900 } } as Story['scenes'][number];
  expect((await view({ handoff: story({ items: [note], scenes: [scene] }) })).status).toBe('ready');
});
