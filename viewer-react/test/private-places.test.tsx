/**
 * Home and work, left out of what leaves Atlas (src/memory/privatePlaces.ts): the journey file of the
 * scrapbook, the exports and the History Studio. Made-up places in Lisbon.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildScrapbookStory, KNOWN_PLACE_CANDIDATES_QUERY, KNOWN_PLACES_QUERY, PRIVATE_VISITS_QUERY, type ScrapbookEntry, type Story,
} from '@companion-atlas/story';

import { memoryGraphQL, type MemorySource } from '../src/memory/client.js';
import { askPrivatePlaces, forgetPrivatePlaces, LeavingContext, leavingCopy, usePrivatePlaces, withJourneyTitle } from '../src/memory/privatePlaces.js';
import * as film from '../src/scrapbook/film.js';
import { putBackKeyFor, readPutBack, usePutBack } from '../src/scrapbook/putBack.js';
import { ANYWAY_CONFIRM, PrivatePlacesNote } from '../src/ui/PrivatePlacesNote.js';
import { HistoryStudio, rowsThatLeave, stopsStory } from '../src/ui/HistoryStudio.js';
import { ScrapbookDrawer } from '../src/ui/ScrapbookDrawer.js';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { all, click, mount, settle, use, words } from './mount.js';

const HOME = { lat: 38.7211, lon: -9.1456 };
const MEMORY: MemorySource = { url: 'https://memory.test', apiKey: 'k1' };
const HISTORY: MemorySource = { url: 'https://memory.test', token: 'h1', historyScope: true };

const entry = (id: string, title: string, lat: number, lon: number, at: string): ScrapbookEntry =>
  ({ id, title, place: title, lat, lon, timeMs: Date.parse(at) });
/** A weekend that leaves from home and comes back to it. */
const STOPS = [
  entry('leave', 'Home', 38.7213, -9.1452, '2026-11-07T08:00:00Z'),
  entry('castle', 'Castelo de São Jorge', 38.7139, -9.1334, '2026-11-07T11:00:00Z'),
  entry('belem', 'Belém', 38.6916, -9.2160, '2026-11-08T12:00:00Z'),
  entry('back', 'Home', 38.7208, -9.1460, '2026-11-08T19:00:00Z'),
];
const WEEKEND = buildScrapbookStory(STOPS);
/** What puts back the stop that leaves from home and the one that comes back to it: where and when they are. */
const LEAVE = 'stop@38.7213,-9.1452@2026-11-07T08:00:00.000Z';
const BACK = 'stop@38.7208,-9.1460@2026-11-08T19:00:00.000Z';

/** A Memory that knows a home, guessed one, or answers with an error, or never answers. */
function memory(answer: 'home' | 'guessed' | 'nothing' | 'refuses' | 'hangs') {
  const sent: string[] = [];
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const { query } = JSON.parse(init.body as string) as { query: string };
    sent.push(query);
    if (answer === 'hangs') {
      return new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    if (answer === 'refuses') return Response.json({ errors: [{ message: 'Forbidden resource' }] });
    if (query === KNOWN_PLACE_CANDIDATES_QUERY) {
      return Response.json({ data: { knownPlaceCandidates: answer === 'guessed' ? [{ kind: 'home', lat: HOME.lat, lng: HOME.lon }] : [] } });
    }
    if (query === KNOWN_PLACES_QUERY) {
      return Response.json({ data: { knownPlaces: answer === 'home' ? [{ id: 'k1', kind: 'home', coordinates: { lat: HOME.lat, lng: HOME.lon } }] : [] } });
    }
    return Response.json({ data: { search: { pageInfo: { hasNextPage: false, endCursor: null }, edges: [] } } });
  });
  vi.stubGlobal('fetch', fetch);
  return { fetch, sent };
}

let stored: Map<string, string>;
beforeEach(() => {
  forgetPrivatePlaces();
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('asking Memory', () => {
  it('may ask where home and work are with an approved history connection and nothing more than before', async () => {
    memory('home');
    await expect(memoryGraphQL(HISTORY, KNOWN_PLACES_QUERY, {})).resolves.toMatchObject({ knownPlaces: [{ kind: 'home' }] });
    await expect(memoryGraphQL(HISTORY, PRIVATE_VISITS_QUERY, { first: 100 })).resolves.toMatchObject({ search: {} });
    await expect(memoryGraphQL(HISTORY, 'query { me { id } }', {})).rejects.toThrow('permits located history only');
  });

  it('asks once for the same days and again after Memory did not answer', async () => {
    const refusing = memory('refuses');
    await expect(askPrivatePlaces(MEMORY, WEEKEND)).rejects.toThrow('Forbidden resource');
    expect(refusing.fetch).toHaveBeenCalledTimes(1);

    const answering = memory('home');
    await expect(askPrivatePlaces(MEMORY, WEEKEND)).resolves.toEqual([{ kind: 'home', ...HOME }]);
    await askPrivatePlaces(MEMORY, WEEKEND);
    // Known places, the guessed ones, then one page of visits. The second time nothing is sent.
    expect(answering.sent).toEqual([KNOWN_PLACES_QUERY, KNOWN_PLACE_CANDIDATES_QUERY, PRIVATE_VISITS_QUERY]);
    // After a while, a new home in Memory counts.
    await askPrivatePlaces(MEMORY, WEEKEND, Date.now() + 11 * 60_000);
    expect(answering.sent).toHaveLength(6);
  });

  it('counts the homes Memory guessed, except over a history connection, which may not ask for them', async () => {
    const guessing = memory('guessed');
    await expect(askPrivatePlaces(MEMORY, WEEKEND)).resolves.toEqual([{ kind: 'home', ...HOME }]);
    await expect(askPrivatePlaces(HISTORY, WEEKEND)).resolves.toEqual([]);
    expect(guessing.sent.filter((query) => query === KNOWN_PLACE_CANDIDATES_QUERY)).toHaveLength(1);
  });

  it('gives up on a Memory that never answers, so that it can be asked again', async () => {
    memory('hangs');
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const soon = new AbortController();
      setTimeout(() => soon.abort(new DOMException('The operation timed out.', 'TimeoutError')), 5);
      return soon.signal;
    });
    const places = use(() => usePrivatePlaces(MEMORY, WEEKEND));
    await vi.waitFor(() => expect(places.current().state).toMatchObject({ s: 'unknown', msg: expect.stringContaining("Couldn't reach Companion Memory") }));
    const { page, unmount } = mount(createElement(PrivatePlacesNote, {
      state: places.current().state, leftOut: [], putBack: [], onPutBack: vi.fn(), onLeaveOut: vi.fn(), onRetry: places.current().retry,
      onAnyway: vi.fn(), lineClass: 'sb-status', buttonClass: 'sb-browse',
    }));
    expect(words(page)).toContain('Try again');
    unmount();
    places.unmount();
  });

  it('hands the copy out without the check once the person says so, until it asks again', async () => {
    memory('refuses');
    const places = use(() => usePrivatePlaces(MEMORY, WEEKEND));
    await vi.waitFor(() => expect(places.current().state).toMatchObject({ s: 'unknown' }));
    places.current().anyway();
    await settle();
    expect(places.current().state).toEqual({ s: 'unchecked', msg: 'Forbidden resource' });
    expect(leavingCopy(WEEKEND, places.current().state, []).story).toBe(WEEKEND);
    memory('home');
    places.current().retry();
    await vi.waitFor(() => expect(places.current().state).toMatchObject({ s: 'known' }));
    places.unmount();
  });

  it('says where they are for a story and waits while it asks', async () => {
    memory('home');
    const places = use(() => usePrivatePlaces(MEMORY, WEEKEND));
    expect(places.current().state).toEqual({ s: 'checking' });
    await vi.waitFor(() => expect(places.current().state).toEqual({ s: 'known', places: [{ kind: 'home', ...HOME }] }));
    places.unmount();

    // Without Memory, or without a place in the story, there is nothing to ask.
    expect(use(() => usePrivatePlaces(null, WEEKEND)).current().state).toEqual({ s: 'off' });
    const nowhere = { ...WEEKEND, scenes: [], media: [] } as Story;
    expect(use(() => usePrivatePlaces(MEMORY, nowhere)).current().state).toEqual({ s: 'off' });
  });

  it('says so when Memory does not answer and asks again when told to', async () => {
    memory('refuses');
    const places = use(() => usePrivatePlaces(MEMORY, WEEKEND));
    await vi.waitFor(() => expect(places.current().state).toMatchObject({ s: 'unknown', msg: 'Forbidden resource' }));
    memory('home');
    places.current().retry();
    await vi.waitFor(() => expect(places.current().state).toMatchObject({ s: 'known' }));
    places.unmount();
  });
});

describe('the copy that leaves', () => {
  const known = { s: 'known' as const, places: [{ kind: 'home' as const, ...HOME }] };

  it('goes without the stops at home and keeps the rest of the journey', () => {
    expect(WEEKEND.title).toBe('Home · Nov 7–8, 2026');
    const copy = withJourneyTitle(leavingCopy(WEEKEND, known, []), WEEKEND, STOPS);
    expect(copy.story!.scenes.map(({ id }) => id)).toEqual(['sb-castle', 'sb-belem']);
    expect(copy.leftOut.map(({ id, key }) => [id, key])).toEqual([['sb-leave', LEAVE], ['sb-back', BACK]]);
    // The title that Atlas gave it is made from the stops that are left.
    expect(copy.story!.title).toBe('Castelo de São Jorge → Belém · Nov 7–8, 2026');
    expect(JSON.stringify(copy.story)).not.toMatch(/38\.721|Home/);
    // The scrapbook keeps all of it.
    expect(WEEKEND.scenes).toHaveLength(4);
  });

  it('keeps a title that somebody wrote', () => {
    const theirs = { ...WEEKEND, title: 'Our weekend' };
    expect(withJourneyTitle(leavingCopy(theirs, known, []), theirs, STOPS).story!.title).toBe('Our weekend');
  });

  it('keeps a stop that was put back', () => {
    const copy = leavingCopy(WEEKEND, known, [BACK]);
    expect(copy.story!.scenes.map(({ id }) => id)).toEqual(['sb-castle', 'sb-belem', 'sb-back']);
    expect(copy.putBack.map(({ key }) => key)).toEqual([BACK]);
  });

  it('is the same journey without Memory, or when nothing is near home', () => {
    expect(leavingCopy(WEEKEND, { s: 'off' }, []).story).toBe(WEEKEND);
    expect(leavingCopy(WEEKEND, { s: 'known', places: [] }, []).story).toBe(WEEKEND);
    expect(leavingCopy(WEEKEND, { s: 'known', places: [{ kind: 'work', lat: 40, lon: -8 }] }, []).story).toBe(WEEKEND);
  });

  it('waits while Memory is asked and when it did not answer', () => {
    expect(leavingCopy(WEEKEND, { s: 'checking' }, []).story).toBeNull();
    expect(leavingCopy(WEEKEND, { s: 'unknown', msg: 'Forbidden resource' }, []).story).toBeNull();
  });
});

describe('the History Studio file and film', () => {
  it('checks a photo inside the boundary even when its visit was just outside', () => {
    const row = {
      ...STOPS[1]!, lat: HOME.lat + 301 / 111195, lon: HOME.lon,
      media: { url: 'https://photos.test/private.jpg', location: { lat: HOME.lat + 299 / 111195, lon: HOME.lon } },
    } as AtlasMemory;
    const known = { s: 'known' as const, places: [{ kind: 'home' as const, ...HOME }] };
    const story = buildScrapbookStory([row]);
    expect(leavingCopy(story, known, []).story?.media).toEqual([]);
    const copy = leavingCopy(stopsStory([row]), known, []);
    expect(rowsThatLeave([row], copy)).toEqual([]);
  });

  it('discards an existing film when Home is left out again and rebuilds from the remaining stops', async () => {
    memory('home');
    vi.stubGlobal('window', {});
    vi.spyOn(film, 'recordingType').mockReturnValue('video/webm');
    const make = vi.spyOn(film, 'makeFilm').mockResolvedValue(new Blob(['film'], { type: 'video/webm' }));
    const rows = STOPS as unknown as AtlasMemory[];
    function Studio() {
      const choices = usePutBack('studio');
      return createElement(LeavingContext.Provider, { value: { memory: MEMORY, ...choices } },
        createElement(HistoryStudio, { memories: rows, sample: false, initial: '', onBack: vi.fn(), onPlay: vi.fn(), onVisit: vi.fn() }));
    }
    const { page, unmount } = mount(createElement(Studio));
    const button = (text: string) => all(page, 'button').find((node) => words(node) === text);
    try {
      await vi.waitFor(() => expect(button('Put back')).toBeDefined());
      click(button('Put back')!);
      click(button('Make silent film')!);
      await vi.waitFor(() => expect(button('Save film')).toBeDefined());
      expect(make.mock.calls[0]![0].map(({ memory }) => memory.id)).toEqual(['leave', 'castle', 'belem', 'back']);
      click(button('Leave out')!);
      expect(button('Save film')).toBeUndefined();
      expect(words(page)).not.toContain('film is ready');
      click(button('Make silent film')!);
      await vi.waitFor(() => expect(button('Save film')).toBeDefined());
      expect(make.mock.calls[1]![0].map(({ memory }) => memory.id)).toEqual(['castle', 'belem']);
    } finally {
      unmount();
    }
  });

  it('go without the stop at home until it is put back', () => {
    const rows = STOPS.map(({ id, title, lat, lon, timeMs }) => ({ id, title, lat, lon, timeMs })) as unknown as AtlasMemory[];
    const known = { s: 'known' as const, places: [{ kind: 'home' as const, ...HOME }] };
    const copy = leavingCopy(stopsStory(rows), known, []);
    expect(rowsThatLeave(rows, copy)!.map(({ id }) => id)).toEqual(['castle', 'belem']);
    const back = copy.leftOut.find(({ id }) => id === 'back')!.key;
    expect(rowsThatLeave(rows, leavingCopy(stopsStory(rows), known, [back]))!.map(({ id }) => id)).toEqual(['castle', 'belem', 'back']);
    expect(rowsThatLeave(rows, leavingCopy(stopsStory(rows), { s: 'checking' }, []))).toBeNull();
  });
});

describe('what was put back', () => {
  it('is kept with the scrapbook and taken away again', async () => {
    const chosen = use(() => usePutBack('my-map'));
    chosen.current().add(['sb-leave', 'sb-back']);
    await settle();
    expect(chosen.current().putBack).toEqual(['sb-leave', 'sb-back']);
    expect(readPutBack('my-map')).toEqual(['sb-leave', 'sb-back']);

    chosen.current().remove(['sb-leave']);
    await settle();
    expect(JSON.parse(stored.get(putBackKeyFor('my-map'))!)).toEqual(['sb-back']);
    chosen.current().remove(['sb-back']);
    await settle();
    expect(stored.has(putBackKeyFor('my-map'))).toBe(false);
    chosen.unmount();
  });

  it('belongs to one scrapbook', () => {
    stored.set(putBackKeyFor('my-map'), JSON.stringify(['sb-back', 7]));
    expect(readPutBack('my-map')).toEqual(['sb-back']);
    expect(readPutBack('other-map')).toEqual([]);
    expect(readPutBack(null)).toEqual([]);
  });
});

describe('the note', () => {
  const copy = leavingCopy(WEEKEND, { s: 'known', places: [{ kind: 'home', ...HOME }] }, [BACK]);
  const note = (state: Parameters<typeof PrivatePlacesNote>[0]['state'], on: Record<string, unknown> = {}) => createElement(PrivatePlacesNote, {
    state, leftOut: copy.leftOut, putBack: copy.putBack, onPutBack: vi.fn(), onLeaveOut: vi.fn(), onRetry: vi.fn(), onAnyway: vi.fn(),
    lineClass: 'sb-status', buttonClass: 'sb-browse', ...on,
  });

  it('says what is left out and what was put back, with a button for each', () => {
    const onPutBack = vi.fn();
    const onLeaveOut = vi.fn();
    const { page, unmount } = mount(note({ s: 'known', places: [] }, { onPutBack, onLeaveOut }));
    expect(words(page)).toContain('1 stop at Home is left out.');
    expect(words(page)).toContain('1 stop at Home is put back.');
    const [putBack, leaveOut] = all(page, 'button');
    click(putBack!);
    click(leaveOut!);
    expect(onPutBack).toHaveBeenCalledWith([LEAVE]);
    expect(onLeaveOut).toHaveBeenCalledWith([BACK]);
    unmount();
  });

  it('says so while it asks and when Memory did not answer', () => {
    expect(renderToStaticMarkup(note({ s: 'checking' }))).toContain('Checking Companion Memory for home and work');
    expect(renderToStaticMarkup(note({ s: 'off' }))).toBe('');
    const html = renderToStaticMarkup(note({ s: 'unknown', msg: 'Forbidden resource' }));
    expect(html).toMatch(/sb-status err[^]*did not say where they are[^]*Forbidden resource[^]*Try again[^]*Download anyway/);
    expect(renderToStaticMarkup(note({ s: 'unchecked', msg: 'Forbidden resource' }))).toMatch(/Home and work are not checked[^]*Check again/);
  });

  it('asks before it hands the copy out without the check', () => {
    const onAnyway = vi.fn();
    const confirm = vi.fn(() => false);
    vi.stubGlobal('window', { confirm });
    const { page, unmount } = mount(note({ s: 'unknown', msg: 'Forbidden resource' }, { onAnyway, anywayLabel: 'Export anyway' }));
    const anyway = all(page, 'button').find((button) => words(button) === 'Export anyway')!;
    click(anyway);
    expect(confirm).toHaveBeenCalledWith(ANYWAY_CONFIRM);
    expect(onAnyway).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    click(anyway);
    expect(onAnyway).toHaveBeenCalledOnce();
    unmount();
  });

  it('says that layers are shared as they are', () => {
    expect(renderToStaticMarkup(note({ s: 'known', places: [] }, { layers: 'The layer you added is shared as it is.' }))).toContain('The layer you added is shared as it is.');
  });

  it('stands in the scrapbook, whose download waits for Memory', () => {
    const drawer = (over: Record<string, unknown>) => renderToStaticMarkup(createElement(ScrapbookDrawer, {
      open: true, title: '', canSave: false, canClear: true, saveState: { s: 'idle' },
      entries: [{ id: 'castle', title: 'Castle', timeMs: 0, whenDate: 'Nov 7', whenTime: '11 AM', tod: 'day', gradient: 'g' }],
      onClose: vi.fn(), onTitle: vi.fn(), onRemove: vi.fn(), onClear: vi.fn(), onCurate: vi.fn(), onPlay: vi.fn(), onSave: vi.fn(), onDownload: vi.fn(),
      ...over,
    }));
    const download = (html: string) => html.match(/<button\b[^>]*aria-label="Download story file"[^>]*>/)?.[0] ?? '';
    expect(download(drawer({ downloadBlocked: true, privacy: note({ s: 'checking' }) }))).toContain('disabled');
    const ready = drawer({ privacy: note({ s: 'known', places: [] }) });
    expect(download(ready)).not.toContain('disabled');
    expect(ready).toContain('1 stop at Home is left out.');
  });
});
