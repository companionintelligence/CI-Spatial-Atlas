import { createElement, StrictMode, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Item, Scene } from '@companion-atlas/story';
import { writeItems } from '../src/authoring/persist.js';
import { useAuthoring, type AuthoringControl } from '../src/authoring/useAuthoring.js';
import { useLayers } from '../src/layers/index.js';
import { useScenes, writeScenes, type SceneControl } from '../src/scenes/index.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { mount } from './mount.js';

// Atlas open twice on the same map: what one window keeps, the other one shows and keeps too.

const pin = (id: string): Item => ({ id, type: 'marker', position: { lat: 1, lon: 2 } });
const window = new EventTarget();
let stored: Map<string, string>;
let writes: string[];

/** What the browser tells every other window after one has written. */
const wrote = (key: string | null) => window.dispatchEvent(Object.assign(new Event('storage'), { key }));

function use<T>(hook: () => T): { current: () => T; unmount: () => void } {
  let latest: T;
  // As on the development server, where React runs every effect of a new page twice.
  const { unmount } = mount(createElement(StrictMode, null, createElement(() => { latest = hook(); return null; })));
  return { current: () => latest, unmount };
}

beforeEach(() => {
  stored = new Map();
  writes = [];
  vi.stubGlobal('window', window);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { writes.push(key); stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('drawings', async () => {
  const draw = use<AuthoringControl>(() => useAuthoring(null, { story: null, enabled: false, scope: null }));
  writeItems(null, [pin('theirs')]);
  wrote('atlas.drawn.v1');
  await vi.waitFor(() => expect(draw.current().items.map((item) => item.id)).toEqual(['theirs']));
  stored.clear();
  wrote(null);
  await vi.waitFor(() => expect(draw.current().items).toEqual([]));
  draw.unmount();
});

it('scenes, and nobody else’s', async () => {
  const scene = (id: string): Scene => ({ id, title: id });
  const deck = use<SceneControl>(() => useScenes('story:a'));
  writeScenes('story:b', { scenes: [scene('b')] });
  wrote('atlas.scenes.v1:story:b');
  writeScenes('story:a', { scenes: [scene('a')] });
  wrote('atlas.scenes.v1:story:a');
  await vi.waitFor(() => expect(deck.current().scenes.map(({ id }) => id)).toEqual(['a']));
  deck.unmount();
});

it('scrapbook drafts, without writing back what was only read', async () => {
  const key = 'atlas.scrapbook.v1:trip';
  const book = use(() => useScrapbook('trip'));
  stored.set(key, JSON.stringify({ memoryIds: ['harbor'] }));
  wrote(key);
  await vi.waitFor(() => expect(book.current().has('harbor')).toBe(true));
  expect(writes).toEqual([]);
  book.current().add('market');
  await vi.waitFor(() => expect(writes).toEqual([key]));
  expect(JSON.parse(stored.get(key)!).memoryIds).toEqual(['harbor', 'market']);
  book.unmount();
});

it('scrapbook drafts that somebody clears, right after the first stop too', async () => {
  const book = use(() => useScrapbook('trip'));
  book.current().add('harbor');
  await vi.waitFor(() => expect(book.current().count).toBe(1));
  book.current().clear();
  await vi.waitFor(() => expect(book.current().count).toBe(0));
  book.unmount();
  const again = use(() => useScrapbook('trip'));
  expect(again.current().count).toBe(0);
  again.unmount();
});

it('layers, which a start does not write back', async () => {
  const key = 'atlas.layers.v1';
  const kept = () => JSON.parse(stored.get(key)!).layers.map(({ name }: { name: string }) => name);
  const city = (name: string) => [`https://tiles.example/${name}/{z}/{x}/{y}.png`, { name }] as const;
  const here = use(() => useLayers(null));
  const there = use(() => useLayers(null));
  await there.current().addByUrl(...city('London'));
  await vi.waitFor(() => expect(kept()).toEqual(['London']));
  wrote(key);
  await vi.waitFor(() => expect(here.current().layers).toHaveLength(1));
  await here.current().addByUrl(...city('Paris'));
  await vi.waitFor(() => expect(kept()).toEqual(['London', 'Paris']));
  there.unmount();
  here.unmount();

  writes = [];
  const next = use(() => useLayers(null));
  await vi.waitFor(() => expect(next.current().layers).toHaveLength(2));
  expect(writes).toEqual([]);
  next.unmount();
});

it('layers, each person’s in their own place', async () => {
  let signIn!: (who: string) => void;
  const stack = use(() => {
    const [who, setWho] = useState<string | null>(null);
    signIn = setWho;
    return useLayers(who);
  });
  await stack.current().addByUrl('https://tiles.example/a/{z}/{x}/{y}.png', { name: 'Before signing in' });
  await vi.waitFor(() => expect(writes).toEqual(['atlas.layers.v1']));
  stored.set('atlas.layers.v1:ben', JSON.stringify({ v: 1, layers: [] }));
  writes = [];
  signIn('ben');
  await vi.waitFor(() => expect(stack.current().layers).toEqual([]));
  // Not even for a moment, while Ben's list was being read.
  expect(writes).toEqual([]);
  stack.unmount();
});

it('the draft of their own map, which an earlier version kept under the id of the file on it', async () => {
  const key = 'atlas.scrapbook.v1:local-imports';
  const before = JSON.stringify({ memoryIds: ['harbor'] });
  stored.set('atlas.scrapbook.v1:trip', before);
  const book = use(() => useScrapbook('local-imports', 'trip'));
  expect(book.current().has('harbor')).toBe(true);
  book.current().clear();
  await vi.waitFor(() => expect(writes).toEqual([key]));
  book.unmount();
  // An emptied draft stays empty, and the old one is still there for the story that it belongs to.
  expect(stored.get('atlas.scrapbook.v1:trip')).toBe(before);
  const again = use(() => useScrapbook('local-imports', 'trip'));
  expect(again.current().count).toBe(0);
  again.unmount();
});
