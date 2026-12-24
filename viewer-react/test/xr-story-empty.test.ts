/** A map that a headset can show nothing of: notes and pins without a date have no place in VR. */
import { createElement } from 'react';
import { expect, it, vi } from 'vitest';
import { STORY_SCHEMA_ID, type Story } from '@companion-atlas/story';
import { useXRStory, type XRStory } from '../src/renderers/xr/useXRStory.js';
import { XRAtlasApp } from '../src/renderers/xr/XRAtlasApp.js';
import { all, mount, words } from './mount.js';

const loaded = vi.hoisted(() => ({ source: 'story', sample: true, handoff: null as unknown }));
const story = (over: Partial<Story>): Story => ({ schema: STORY_SCHEMA_ID, id: 'local-imports', title: 'My map', scenes: [], ...over });
const SAMPLE = story({ id: 'world-postcards', items: [{ id: 'pier', type: 'marker', time: '2026-05-01T10:00:00Z', position: { lat: 1, lon: 2 } }] });
let base = SAMPLE;

vi.mock('../src/story/useStory.js', () => ({
  useStory: () => ({ story: base, error: null, loading: false, source: loaded.source, isSample: loaded.source === 'story' && loaded.sample, memory: null }),
}));
vi.mock('../src/story/localHandoff.js', () => ({ readLocalHandoff: async () => loaded.handoff && { story: loaded.handoff }, localHandoffScope: () => null }));
vi.mock('../src/story/usePlaces.js', () => ({ usePlaces: () => ({ places: [] }) }));
vi.mock('../src/renderers/XRStoryScene.js', () => ({ XRStoryScene: () => null }));

async function view(from: { source?: string; story?: Story; handoff?: Story; shared?: boolean; search?: string }) {
  vi.stubGlobal('window', { location: { search: from.search ?? '' } });
  loaded.source = from.source ?? 'story';
  loaded.sample = !from.shared;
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

it('leads back to the map that somebody left, not to the sample', async () => {
  loaded.handoff = story({ items: [note] });
  base = SAMPLE;
  // The time of a stop alone would be a link into the sample.
  vi.stubGlobal('window', { location: { search: '?t=1798125525906', href: 'https://atlas.example/?renderer=xr&t=1798125525906' } });
  const { page, unmount } = mount(createElement(XRAtlasApp));
  await vi.waitFor(() => expect(words(page)).toContain('No places yet'));
  expect(new URL(all(page, 'a')[0]!.props.href).searchParams.get('xrReturn')).toBe('1');
  unmount();
  vi.unstubAllGlobals();
});

it('opens a map with a stop, or with only a line', async () => {
  expect((await view({})).status).toBe('ready');
  const line = { id: 'l', type: 'line', positions: [{ lat: 1, lon: 2 }, { lat: 2, lon: 3 }] } as unknown as typeof note;
  expect((await view({ handoff: story({ items: [note, line] }) })).status).toBe('ready');
  const scene = { id: 's', title: 'From the pier', camera: { lat: 1, lon: 2, height: 900 } } as Story['scenes'][number];
  expect((await view({ handoff: story({ items: [note], scenes: [scene] }) })).status).toBe('ready');
});

it('opens somebody’s story at its beginning, and one’s own history at the newest memory', async () => {
  const stop = (id: string, time?: string) => ({ id, type: 'marker', title: id, ...(time ? { time } : {}), position: { lat: 1, lon: 2 } }) as typeof note;
  const trip = story({ id: 'trip', items: [stop('market', '2026-05-02T10:00:00Z'), stop('pier', '2026-05-01T10:00:00Z')] });
  const opening = async (from: Parameters<typeof view>[0]) => {
    const seen = await view(from);
    return seen.status === 'ready' ? [seen.story.focusedId, seen.story.openingMs] : seen.status;
  };
  const [first, last] = [Date.parse('2026-05-01T10:00:00Z'), Date.parse('2026-05-02T10:00:00Z')];
  expect(await opening({ shared: true, story: trip })).toEqual(['pier', first]);
  expect(await opening({ source: 'memory', story: trip })).toEqual(['market', last]);
  expect(await opening({ story: { ...trip, id: 'world-postcards' } })).toEqual(['pier', first]);
  // The first sample begins with the whole globe.
  expect(await opening({ story: { ...trip, id: 'pacific-journey' } })).toEqual([null, null]);
  // A link to a moment, or what they took along into the headset, says where to begin.
  expect(await opening({ shared: true, story: trip, search: `?t=${last}` })).toEqual(['market', last]);
  expect(await opening({ shared: true, story: trip, handoff: trip })).toEqual(['market', last]);
  expect((await opening({ shared: true, story: story({ id: 'trip', items: [stop('house'), stop('barn')] }) }))[0]).toBe('house');
});
