import { createElement, useState, type ComponentProps } from 'react';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import type { Scene } from '@companion-atlas/story';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { SceneList } from '../src/scenes/SceneList.js';
import { useScenes } from '../src/scenes/useScenes.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { ScrapbookDrawer } from '../src/ui/ScrapbookDrawer.js';
import { UndoLine } from '../src/ui/UndoLine.js';
import { all, mount, use, words, type Node } from './mount.js';

// One tap on a bin takes away what somebody wrote, so there has to be a way back.

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.stubGlobal('document', { body: {}, activeElement: null });
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const none = () => {};
const undo = (page: Node) => all(page, 'button').find((button) => words(button) === 'Undo');

describe('a deleted scene', () => {
  const titles = (scenes: readonly Scene[]) => scenes.map((scene) => scene.title);
  const kept = () => titles(JSON.parse(stored.get('atlas.scenes.v1')!).scenes);

  it('goes back to its place, with everything that it had', async () => {
    const deck = use(() => useScenes(null));
    const [, second] = ['Harbor', 'Market', 'Beach'].map((title) => deck.current().create({ title, narrative: `About the ${title}` }));
    await vi.waitFor(() => expect(deck.current().count).toBe(3));
    deck.current().remove(second!.id);
    await vi.waitFor(() => expect(titles(deck.current().scenes)).toEqual(['Harbor', 'Beach']));
    expect(deck.current().removed).toEqual(second);
    // What they do to other scenes in between stays.
    deck.current().update(deck.current().scenes[0]!.id, { title: 'Old harbor' });
    await vi.waitFor(() => expect(kept()).toEqual(['Old harbor', 'Beach']));
    deck.current().putBack();
    await vi.waitFor(() => expect(titles(deck.current().scenes)).toEqual(['Old harbor', 'Market', 'Beach']));
    expect(deck.current().scenes[1]).toEqual(second);
    expect(deck.current().removed).toBeNull();
    expect(kept()).toEqual(['Old harbor', 'Market', 'Beach']);
    deck.unmount();
  });

  it('is not put into the deck of another map', async () => {
    let open!: (map: string | null) => void;
    const deck = use(() => {
      const [map, setMap] = useState<string | null>(null);
      open = setMap;
      return useScenes(map);
    });
    const { id } = deck.current().create({ title: 'Harbor' });
    await vi.waitFor(() => expect(deck.current().count).toBe(1));
    deck.current().remove(id);
    await vi.waitFor(() => expect(deck.current().removed).not.toBeNull());
    open('story:other');
    await vi.waitFor(() => expect(deck.current().removed).toBeNull());
    deck.current().putBack();
    expect(deck.current().count).toBe(0);
    deck.unmount();
  });

  it('is named in the list, with a button for it', () => {
    const onPutBack = vi.fn();
    const list = (removed: Scene | null) => mount(createElement(SceneList, {
      scenes: [], selectedId: null, onSelect: none, onCreate: none, onRemove: none, onMove: none, removed, onPutBack,
    })).page;
    expect(undo(list(null))).toBeUndefined();
    const page = list({ id: 'a', title: 'Harbor' });
    expect(words(page)).toContain('“Harbor” was deleted.');
    expect(undo(page)!.props['aria-label']).toBe('Undo deleting Harbor');
    undo(page)!.props.onClick();
    expect(onPutBack).toHaveBeenCalledOnce();
    expect(words(list({ id: 'a', title: ' ' }))).toContain('The scene was deleted.');
  });
});

it('the button takes the focus, unless that is somewhere else because the panel was opened later', () => {
  const [body, elsewhere] = [{}, {}];
  for (const activeElement of [body, elsewhere]) {
    const page = { body, activeElement };
    vi.stubGlobal('document', page);
    const line = mount(createElement(UndoLine, { text: 'Gone.', label: 'Undo', onUndo: none }));
    expect(page.activeElement).toBe(activeElement === body ? undo(line.page) : elsewhere);
    line.unmount();
  }
});

describe('the scrapbook', () => {
  const filled = async () => {
    const book = use(() => useScrapbook('trip'));
    book.current().add('harbor');
    book.current().setCaption('market', 'We ate far too much.');
    book.current().setTitle('Summer');
    await vi.waitFor(() => expect(book.current().draft.title).toBe('Summer'));
    return book;
  };

  it('gets back what was cleared', async () => {
    const book = await filled();
    const before = book.current().draft;
    expect(book.current().undo).toBeUndefined();
    book.current().clear();
    await vi.waitFor(() => expect(book.current().count).toBe(0));
    expect(book.current().undo!.what).toBe('all');
    book.current().undo!.run();
    await vi.waitFor(() => expect(book.current().draft).toEqual(before));
    expect(book.current().undo).toBeUndefined();
    await vi.waitFor(() => expect(JSON.parse(stored.get('atlas.scrapbook.v2:trip')!)).toMatchObject({
      title: 'Summer', entries: [{ id: 'harbor' }, { id: 'market', caption: 'We ate far too much.' }],
    }));
    book.unmount();
  });

  it('gets back one memory with its caption, until something else changes', async () => {
    const book = await filled();
    book.current().remove('market');
    await vi.waitFor(() => expect(book.current().draft.captions).toEqual([]));
    expect(book.current().undo!.what).toBe('one');
    book.current().undo!.run();
    await vi.waitFor(() => expect(book.current().draft.captions).toEqual([{ id: 'market', text: 'We ate far too much.' }]));
    book.current().remove('market');
    await vi.waitFor(() => expect(book.current().undo).toBeDefined());
    book.current().add('beach');
    await vi.waitFor(() => expect(book.current().has('beach')).toBe(true));
    expect(book.current().undo).toBeUndefined();
    book.unmount();
  });

  it('offers it in the drawer, also when that is empty, and shows what is not on the map', () => {
    const run = vi.fn();
    const drawer = (more: Partial<ComponentProps<typeof ScrapbookDrawer>>) => mount(createElement(ScrapbookDrawer, {
      open: true, entries: [], title: '', canSave: false, canClear: false, saveState: { s: 'idle' }, onClose: none, onTitle: none,
      onRemove: none, onClear: none, onCurate: none, onPlay: none, onSave: none, onDownload: none, ...more,
    })).page;
    // Where a screen reader hears of it, from the start.
    const status = (page: ReturnType<typeof drawer>) => all(page, 'div').filter(({ props }) => props.role === 'status').map(words);
    expect(status(drawer({}))).toEqual(['']);
    const page = drawer({ undo: { what: 'all', run } });
    expect(status(page)).toEqual([expect.stringContaining('The scrapbook was cleared.')]);
    expect(words(page)).toContain('The scrapbook was cleared.');
    undo(page)!.props.onClick();
    expect(run).toHaveBeenCalledOnce();
    const entry = { id: 'a', title: 'Pier', timeMs: 0, whenDate: '', whenTime: '', tod: 'day', gradient: '' } as AtlasMemory;
    expect(words(drawer({ entries: [entry], undo: { what: 'one', run } }))).toContain('The memory was removed.');
    expect(words(drawer({ undo: { what: 'several', run } }))).toContain('The memories were removed.');
    // What this device has no room for is lost with Atlas, if there is anything.
    const lost = 'Not everything could be kept on this device.';
    expect(words(drawer({ notKept: true }))).not.toContain(lost);
    expect(words(drawer({ notKept: true, entries: [entry] }))).toContain(lost);

    const notHere = (more: Partial<ComponentProps<typeof ScrapbookDrawer>>) => all(drawer(more), 'details')
      .filter(({ props }) => String(props.className).includes('sb-away')).map((part) => words(part).replace(/\s+/g, ' ').trim());
    const away = [{ id: 'b', title: 'Lisbon', words: 'So much light.' }, { id: 'c', words: 'Rain.' }, { id: 'd' }];
    expect(notHere({ entries: [entry] })).toEqual([]);
    expect(notHere({ entries: [entry], away: away.slice(0, 1) }))
      .toEqual(['1 more memory is not on the map Its file is not open, or has changed. Lisbon So much light. Remove it from the scrapbook']);
    expect(notHere({ away })).toEqual(['3 memories are not on the map Their files are not open, or have changed. Lisbon So much light. No title Rain. No title Remove them from the scrapbook']);
    expect(notHere({ away, loading: true })).toEqual([]);
  });
});
