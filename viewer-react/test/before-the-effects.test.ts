/** On a slow phone a tap can come between what React draws and the effects of that. It must not be lost, or go astray. */
import 'fake-indexeddb/auto';
import type { Scene, Story } from '@companion-atlas/story';
import { IDBFactory } from 'fake-indexeddb';
import { createElement, useLayoutEffect, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fileNames } from '../src/interop/fileNames.js';
import { importText } from '../src/interop/importFile.js';
import { useImported, type ImportedState } from '../src/interop/useImported.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { useScenes } from '../src/scenes/useScenes.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { keptFiles } from '../src/story/myMap.js';
import { AppErrorBoundary } from '../src/ui/AppStopped.js';
import { mount, settle, use, words } from './mount.js';

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const kept = (key: string) => JSON.parse(stored.get(key) ?? 'null');
const scenes = ['pier', 'market'].map((id, i): Scene =>
  ({ id, title: id, time: `2026-06-0${i + 1}T10:00:00Z`, camera: { location: { lat: 40 + i, lon: -8 } } }));

/** Runs a hook with one value and, after `go`, with the next. `tap` comes when that is drawn, and before its effects. */
function between<T, R>(first: T, hook: (value: T) => R, tap: (now: R) => void) {
  let go!: (value: T) => void;
  const page = use(() => {
    const [value, setValue] = useState(first);
    go = setValue;
    const now = hook(value);
    useLayoutEffect(() => { if (value !== first) tap(now); }, [value]);
    return now;
  });
  return { ...page, go };
}

it('what somebody writes into the scrapbook when another map comes stays', async () => {
  const map = () => ({ ...deriveModel({ schema: 'companion.atlas/story@1', id: 'sample', title: 'Sample', scenes, items: [] } as Story),
    names: fileNames([]), drafts: [] });
  const saved = () => kept('atlas.scrapbook.v2:sample');
  const book = between(map(), (on) => useScrapbook('sample', on), (now) => now.setCaption('market', 'Rain.'));
  book.current().add('pier');
  await vi.waitFor(() => expect(saved()?.entries).toHaveLength(1));
  book.go(map());
  await settle();
  // All that the new map led to is over once this is kept.
  book.current().setTitle('Summer');
  await vi.waitFor(() => expect(saved().title).toBe('Summer'));
  expect(saved().entries).toMatchObject([{ id: 'pier' }, { id: 'market', caption: 'Rain.' }]);
  book.unmount();
});

it('what somebody changes in a scene goes to the map of that scene, not to the next one', async () => {
  const MEMORY = 'https://memory.example.org';
  const [pier, market] = scenes;
  for (const [scope, scene] of [['sample', pier], [MEMORY, market]]) {
    stored.set(`atlas.scenes.v1:${scope}`, JSON.stringify({ v: 1, scenes: [scene], adoptedFrom: null }));
  }
  const titles = () => deck.current().scenes.map(({ title }) => title);
  const deck = between('sample', (scope) => useScenes(scope), (now) => now.update('pier', { title: 'The pier at night' }));
  await vi.waitFor(() => expect(titles()).toEqual(['pier']));
  deck.go(MEMORY);
  await vi.waitFor(() => expect(titles()).toEqual(['market']));
  expect(kept('atlas.scenes.v1:sample').scenes).toMatchObject([{ id: 'pier', title: 'The pier at night' }]);
  expect(kept(`atlas.scenes.v1:${MEMORY}`).scenes).toMatchObject([{ id: 'market', title: 'market' }]);
  deck.current().update('market', { title: 'The market at noon' });
  expect(kept('atlas.scenes.v1:sample').scenes).toMatchObject([{ id: 'pier' }]);
  expect(kept(`atlas.scenes.v1:${MEMORY}`).scenes).toMatchObject([{ id: 'market', title: 'The market at noon' }]);
  deck.unmount();
});

it('a file is kept once Atlas has drawn it, and not one that they remove as soon as they see it, or one that stops Atlas', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const file = (name: string) => {
    const text = `<gpx><wpt lat="38" lon="-9"><name>${name}</name><time>2026-05-09T10:00:00Z</time></wpt></gpx>`;
    return { ...importText(`${name}.gpx`, text), text };
  };
  const [first, gone, bad] = ['first', 'gone', 'bad'].map(file);
  let files!: ImportedState;
  const Atlas = () => {
    files = useImported(true);
    const names = files.files.map(({ fileName }) => fileName).join();
    if (names.includes('bad')) throw new Error('too much');
    useLayoutEffect(() => {
      if (names === 'gone.gpx') {
        files.removeFile(gone!);
        files.add([first!]);
      }
      if (names === 'first.gpx') files.add([bad!]);
    }, [names]);
    return null;
  };
  const { page } = mount(createElement(AppErrorBoundary, null, createElement(Atlas)));
  await vi.waitFor(() => expect(files.ready).toBe(true));
  files.add([gone!]);
  await vi.waitFor(() => expect(words(page)).toMatch(/Atlas\s+stopped/));
  await vi.waitFor(async () => expect((await keptFiles()).map(({ fileName }) => fileName)).toEqual(['first.gpx']));
});
