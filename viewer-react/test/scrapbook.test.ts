/** The scrapbook on one map (src/scrapbook/useScrapbook.ts), from one start of Atlas to the next. */
import type { Scene, Story } from '@companion-atlas/story';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { deriveModel } from '../src/model/atlasModel.js';
import { fileNames } from '../src/interop/fileNames.js';
import { useStoryGlobe } from '../src/renderers/xr/useStoryGlobe.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { settle, use } from './mount.js';

let stored: Map<string, string>;
let full: boolean;
beforeEach(() => {
  [stored, full] = [new Map(), false];
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: new URL('https://atlas.example.org/') }));
  vi.stubGlobal('location', new URL('https://atlas.example.org/'));
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { if (full) throw new DOMException('Full', 'QuotaExceededError'); stored.set(key, value); },
  });
});
afterEach(() => vi.unstubAllGlobals());

const scenes = ['pier', 'market'].map((id, i): Scene => ({ id, title: id, time: `2026-06-0${i + 1}T10:00:00Z`, camera: { location: { lat: 40 + i, lon: -8 } } }));
const story = { schema: 'companion.atlas/story@1', id: 'sample', title: 'Sample', scenes, items: [] } as Story;
const mapOf = (story: Story) => ({ ...deriveModel(story), names: fileNames([]), drafts: [] });
const map = mapOf(story);
const open = (on = map) => use(() => useScrapbook('sample', on));
const saved = (scope = 'sample') => JSON.parse(stored.get(`atlas.scrapbook.v2:${scope}`) ?? 'null');

it('is there again after a start, with the texts of the Companion', async () => {
  let book = open();
  book.current().setCaption('pier', 'We ate far too much.');
  book.current().setCurated(true);
  await vi.waitFor(() => expect(saved()).toMatchObject({ entries: [{ id: 'pier' }], curated: true }));
  book.unmount();
  book = open();
  expect(book.current().draft).toMatchObject({ memoryIds: ['pier'], captions: [{ id: 'pier', text: 'We ate far too much.' }], curated: true });
  book.unmount();

  // Their Memory no longer has it. That is no file which could be opened.
  book = open(mapOf({ ...story, scenes: [] }));
  expect(book.current()).toMatchObject({ count: 1, away: [] });
  book.current().clear();
  await vi.waitFor(() => expect(saved().entries).toEqual([]));
  book.unmount();
});

it('collects nothing when somebody leaves a caption empty', async () => {
  const book = open();
  book.current().setCaption('pier', ' ');
  await settle();
  expect(book.current().count).toBe(0);
  book.unmount();
});

it('says with any change of what is in it that the texts of the Companion are for another set', async () => {
  const book = open();
  for (const change of ['add', 'setCaption', 'remove'] as const) {
    book.current().setCurated(true);
    await vi.waitFor(() => expect(book.current().draft.curated).toBe(true));
    book.current()[change]('pier', 'Rain.');
    await vi.waitFor(() => expect(book.current().draft.curated).toBe(false));
  }
  book.unmount();
});

it('has what came back with Undo after the next start too', async () => {
  let book = open();
  book.current().add('pier');
  await vi.waitFor(() => expect(saved()?.entries).toHaveLength(1));
  book.unmount();
  book = open();
  book.current().remove('pier');
  await vi.waitFor(() => expect(saved().entries).toHaveLength(0));
  book.current().undo!.run();
  await vi.waitFor(() => expect(saved().entries).toHaveLength(1));
  book.unmount();
});

it('is another one on another map, and nothing of the one before is written into it', async () => {
  let go!: (scope: string) => void;
  const book = use(() => {
    const [scope, setScope] = useState('sample');
    go = setScope;
    return useScrapbook(scope);
  });
  book.current().add('pier');
  await vi.waitFor(() => expect(saved()?.entries).toEqual([{ id: 'pier' }]));
  go('memory');
  await vi.waitFor(() => expect(book.current().draft.memoryIds).toEqual([]));
  book.current().add('harbor');
  await vi.waitFor(() => expect(saved('memory')?.entries).toEqual([{ id: 'harbor' }]));
  expect(saved().entries).toEqual([{ id: 'pier' }]);
  book.unmount();
});

it('says when the device did not keep the last change, until it does', async () => {
  const book = open();
  full = true;
  book.current().add('pier');
  await vi.waitFor(() => expect(book.current()).toMatchObject({ notKept: true, draft: { memoryIds: ['pier'] } }));
  full = false;
  book.current().add('market');
  await vi.waitFor(() => expect(book.current().notKept).toBe(false));
  expect(saved().entries).toHaveLength(2);
  book.unmount();
});

it('has its words in VR, also those of version 0.3.4', () => {
  stored.set('atlas.scrapbook.v1:sample', JSON.stringify({ memoryIds: ['pier'], captions: [{ id: 'pier', text: 'We ate far too much.' }] }));
  const globe = use(() => useStoryGlobe({ story, focusedId: 'pier', draftScope: 'sample' }));
  expect(globe.current().visit.caption).toBe('We ate far too much.');
  globe.unmount();
});
