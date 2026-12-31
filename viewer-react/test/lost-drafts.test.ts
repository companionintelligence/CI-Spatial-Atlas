/**
 * The scrapbook of somebody who connects with an approval in Companion, from one approval to the next. Up to version
 * 1.0.0 each approval had a scrapbook of its own, under a random id, and the next approval could not open it. Two people
 * can share this device, and one person can have two Memories: nobody may get to see a scrapbook that is not theirs.
 */
import 'fake-indexeddb/auto';
import { createElement, useMemo } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { awaitHistoryGrant } from '../src/auth/historyGrant.js';
import { importText, type ImportedFile } from '../src/interop/importFile.js';
import { resolveImportedStory } from '../src/interop/useImported.js';
import { deriveModel } from '../src/model/atlasModel.js';
import { keepData, restoreKeptData } from '../src/native/keptData.js';
import { useXRStory } from '../src/renderers/xr/useXRStory.js';
import { readBook } from '../src/scrapbook/book.js';
import { useScrapbook } from '../src/scrapbook/useScrapbook.js';
import { localHandoffScope } from '../src/story/localHandoff.js';
import { resumeKey } from '../src/story/resume.js';
import { useStory } from '../src/story/useStory.js';
import { mount, settle, use } from './mount.js';

const PORTAL = 'https://hub.ci.computer';
const [HOME, CABIN, COUNTED] = ['https://memory.example.com', 'https://cabin.example.com', 'https://counted.example.com'];
/** An id as Memory gives it out (its `GlobalUID.encode`), of an event with this id in its database. */
const idOf = (event: string) => btoa(`event:${event}`);
const [BEACH, HARBOR, TOWER, LAKE, HUT] = ['a1', 'a2', 'a3', 'b1', 'c1']
  .map((n) => idOf(`0199b6c2-5f3e-7d41-9c${n}-4be21f7a90${n}`)) as [string, string, string, string, string];
/** From a server that only counts. The second is as long as those of Memory. */
const [FIRST, FIRST_IN_FULL] = [idOf('1'), idOf('1'.padStart(36, '0'))];
/** Whose memories each Memory has. */
const MEMORIES: Record<string, Record<string, string[]>> = {
  [HOME]: { ana: [BEACH, HARBOR, TOWER], bea: [LAKE] }, [CABIN]: { ana: [HUT] },
  [COUNTED]: { ana: [FIRST, FIRST_IN_FULL], bea: [FIRST, FIRST_IN_FULL] },
};

class WebStorage {
  /** There is no room for anything more. */
  full = false;
  private values = new Map<string, string>();
  get length() { return this.values.size; }
  key(i: number) { return [...this.values.keys()][i] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) {
    if (this.full) throw new Error('QuotaExceededError');
    this.values.set(key, value);
  }
  removeItem(key: string) { this.values.delete(key); }
  /** All that is kept here. */
  get text() { return JSON.stringify([...this.values]); }
}
let device: WebStorage;
/** Who approves in Companion, and the Memory that they pick there. */
let picked: { account: string; memory: string };
/** What Memory leaves out: somebody deleted it, or the link has other dates. */
let missing: string[];
/** What else happens before Memory has answered. */
let meanwhile: () => unknown;

function newDevice() {
  device = new WebStorage();
  vi.stubGlobal('localStorage', device);
}
const newWindow = () => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: globalThis.location, history: { state: null, replaceState() {} } }));
};
beforeEach(() => {
  newDevice();
  missing = [];
  meanwhile = () => {};
  vi.stubGlobal('location', new URL('https://atlas.ci.computer/'));
  newWindow();
  vi.stubGlobal('fetch', async (input: string, init: { headers?: Record<string, string> } = {}) => {
    const { origin, pathname } = new URL(String(input));
    if (origin === PORTAL) {
      return Response.json(pathname.endsWith('/token')
        ? { access_token: `e30.${btoa(JSON.stringify({ sub: picked.account }))}.x`, refresh_token: 'r', expires_in: 3600, token_type: 'Bearer' }
        : { apps: [{ slug: 'ci-memory', url: picked.memory }] });
    }
    const { sub } = JSON.parse(atob(init.headers!.authorization!.split('.')[1]!)) as { sub: string };
    await meanwhile();
    const edges = MEMORIES[origin]![sub]!.filter((id) => !missing.includes(id)).map((id, i) => ({ node: {
      __typename: 'EventType', id, title: `Visit ${i}`, startTime: `2026-05-1${i}T15:00:00Z`,
      locationCoordinates: { type: 'Point', coordinates: [10 + i, 50] },
      // One is a photo, and the others are only a place and a date.
      ...(id === BEACH ? { mediaContentType: 'image/jpeg', previewUrl: '/photos/beach?small', mediaUrl: '/photos/beach' } : {}),
    } }));
    return Response.json({ data: { search: { totalCount: edges.length, pageInfo: { hasNextPage: false }, edges } } });
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Approves in Companion, in a new tab. The last approval went with its tab, or has run out. */
async function approve(account: string, memory = HOME) {
  picked = { account, memory };
  vi.stubGlobal('sessionStorage', new WebStorage());
  await awaitHistoryGrant({ deviceCode: 'd', userCode: 'c', verificationUrl: PORTAL, intervalSeconds: 0.001, expiresAt: Date.now() + 60_000 });
}

/** Approves, and opens Atlas with its map and scrapbook as the app puts them together. */
async function connect(account: string, memory = HOME, files: ImportedFile[] = []) {
  await approve(account, memory);
  let atlas!: ReturnType<typeof useStory>;
  let book!: ReturnType<typeof useScrapbook>;
  const { unmount } = mount(createElement(() => {
    atlas = useStory();
    const { story, source, memory } = atlas;
    const map = useMemo(() => {
      if (!story) return undefined;
      const { baseStory, names } = resolveImportedStory(story, false, files);
      const { memories, covered } = deriveModel(baseStory!);
      return { memories, covered, names, drafts: [] };
    }, [story]);
    book = useScrapbook(story && source === 'memory' ? localHandoffScope(story, source, memory) : null, map);
    return null;
  }));
  await vi.waitFor(() => expect(atlas.loading).toBe(false));
  await settle();
  expect(atlas).toMatchObject({ error: null, source: 'memory' });
  return {
    get book() { return book; },
    /** The title, and each stop with its words. */
    get shows(): [string, Record<string, string>] {
      const { title, memoryIds, captions } = book.draft;
      return [title, Object.fromEntries(memoryIds.map((id) => [id.replace('mem:', ''), captions.find((caption) => caption.id === id)?.text ?? '']))];
    },
    async reload() {
      const before = atlas.story;
      atlas.reload();
      await vi.waitFor(() => expect(atlas.story).not.toBe(before));
      await settle();
    },
    async close() {
      await settle();
      unmount();
    },
  };
}
/** An empty scrapbook, without a hint of another one. */
const expectNothing = ({ book, shows }: Awaited<ReturnType<typeof connect>>) => {
  expect(shows).toEqual(['', {}]);
  expect(book).toMatchObject({ count: 0, away: [] });
};

/** Where version 1.0.0 and earlier kept a draft: by the address of the Memory and the approval. A sign-in with that address has none. */
const filed = (approval: string | null = crypto.randomUUID(), address = `${HOME}/api`, ...account: string[]) =>
  `memory:${resumeKey(address, JSON.stringify(['companion-memory', approval, ...account]))}`;
/** What version 1.0.0 wrote there. */
function draft(title: string, stops: Record<string, string>, more: object = {}, scope = filed()) {
  device.setItem(`atlas.scrapbook.v2:${scope}`, JSON.stringify({
    title, entries: Object.entries(stops).map(([id, caption]) => ({ id: `mem:${id}`, caption })), travel: [], curated: false, joined: {}, ...more,
  }));
}
/** What version 0.3.4 wrote there. */
function draftBefore(title: string, stops: Record<string, string>, scope = filed()) {
  device.setItem(`atlas.scrapbook.v1:${scope}`, JSON.stringify({
    title, visibility: 'private', memoryIds: Object.keys(stops).map((id) => `mem:${id}`),
    captions: Object.entries(stops).map(([id, text]) => ({ id: `mem:${id}`, text })), travel: [], curated: false,
  }));
}

describe('the scrapbook of an approval in Companion', () => {
  it('is there again when the same person approves again', async () => {
    // As Memory writes it. With another form here, these tests could pass where nobody gets a scrapbook back.
    expect(BEACH).toBe('ZXZlbnQ6MDE5OWI2YzItNWYzZS03ZDQxLTljYTEtNGJlMjFmN2E5MGEx');
    const atlas = await connect('ana');
    atlas.book.setTitle('Lisbon');
    atlas.book.setCaption(`mem:${BEACH}`, 'We swam until dark.');
    await atlas.close();

    const again = await connect('ana');
    expect(again.shows).toEqual(['Lisbon', { [BEACH]: 'We swam until dark.' }]);
    await again.close();
    // It moved. A copy that stayed behind would bring back what they take out.
    expect(device.text.match(/We swam/g)).toHaveLength(1);
  });

  it('has all that earlier approvals left behind', async () => {
    const way = { fromId: `mem:${BEACH}`, toId: `mem:${HARBOR}`, mode: 'ferry' };
    draft('Lisbon', { [BEACH]: 'We swam until dark.', [HARBOR]: '' }, { travel: [way] });
    draft('', { [BEACH]: 'Cold water.', [TOWER]: '204 steps.' }, { travel: [{ ...way, mode: 'walk' }] });
    draftBefore('Last spring', { [HARBOR]: 'Sardines.' });
    const atlas = await connect('ana');
    const [title, { [BEACH]: beach, ...stops }] = atlas.shows;
    expect(title.split(', ').sort()).toEqual(['Last spring', 'Lisbon']);
    expect(beach!.split('\n').sort()).toEqual(['Cold water.', 'We swam until dark.']);
    expect(stops).toEqual({ [HARBOR]: 'Sardines.', [TOWER]: '204 steps.' });
    expect(atlas.book.draft.travel).toHaveLength(1);
    await atlas.close();
  });

  it('keeps the texts that Companion wrote for it', async () => {
    draft('Lisbon', { [BEACH]: 'Day one.' }, { curated: true });
    const atlas = await connect('ana');
    expect(atlas.book.draft).toMatchObject({ title: 'Lisbon', curated: true });
    await atlas.close();
  });

  it('comes without a stop that Memory does not return today, and has it once it does', async () => {
    draft('Lisbon', { [BEACH]: 'We swam until dark.', [HARBOR]: 'Sardines.' });
    missing = [HARBOR];
    let atlas = await connect('ana');
    expect(atlas.shows).toEqual(['Lisbon', { [BEACH]: 'We swam until dark.' }]);
    await atlas.close();
    missing = [];
    atlas = await connect('ana');
    expect(atlas.shows).toEqual(['Lisbon', { [BEACH]: 'We swam until dark.', [HARBOR]: 'Sardines.' }]);
    await atlas.close();
  });

  it('stays as they left it, also when a phone puts back what its storage lost', async () => {
    const copies = new Map<string, string>();
    const phone = { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { AtlasShell: {
      keep: async ({ name, text }: { name: string; text: string }) => { copies.set(name, text); },
      kept: async () => ({ names: [...copies.keys()] }), readKept: async ({ name }: { name: string }) => ({ text: copies.get(name)! }),
    } } };
    draft('Lisbon', { [BEACH]: 'We swam until dark.', [HARBOR]: '' });
    draftBefore('Lisbon', { [TOWER]: '204 steps.' });
    vi.useFakeTimers({ toFake: ['setInterval'] });
    vi.stubGlobal('document', Object.assign(new EventTarget(), { visibilityState: 'hidden' }));
    vi.stubGlobal('Capacitor', phone);
    keepData();
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.waitFor(() => expect(copies.size).toBe(2));
    vi.stubGlobal('Capacitor', undefined);
    vi.stubGlobal('document', undefined);

    let atlas = await connect('ana');
    expect(Object.keys(atlas.shows[1]).sort()).toEqual([BEACH, HARBOR, TOWER]);
    atlas.book.remove(`mem:${BEACH}`);
    await settle();
    atlas.book.remove(`mem:${TOWER}`);
    await atlas.close();

    vi.stubGlobal('Capacitor', phone);
    await restoreKeptData();
    vi.stubGlobal('Capacitor', undefined);
    atlas = await connect('ana');
    expect(atlas.shows).toEqual(['Lisbon', { [HARBOR]: '' }]);
    await atlas.close();
  });

  it('is not written over by one that was open first', async () => {
    let atlas = await connect('ana');
    atlas.book.setCaption(`mem:${TOWER}`, '204 steps.');
    draft('Lisbon', { [BEACH]: 'We swam until dark.' }); // By another window, with version 1.0.0.
    await atlas.reload();
    atlas.book.setCaption(`mem:${HARBOR}`, 'Sardines.');
    await settle();
    expect(atlas.shows).toEqual(['', { [TOWER]: '204 steps.', [HARBOR]: 'Sardines.' }]);
    await atlas.close();
    atlas = await connect('ana');
    expect(atlas.shows).toEqual(['Lisbon', { [TOWER]: '204 steps.', [HARBOR]: 'Sardines.', [BEACH]: 'We swam until dark.' }]);
    await atlas.close();
  });

  it('keeps what they write in a window that was open first, with an approval of its own', async () => {
    const first = await connect('ana');
    const [page, tab] = [window, sessionStorage];
    first.book.setTitle('Lisbon');
    first.book.setCaption(`mem:${BEACH}`, 'We swam until dark.');
    await settle();
    newWindow();
    const second = await connect('ana');
    expect(second.shows).toEqual(['Lisbon', { [BEACH]: 'We swam until dark.' }]);
    await second.close();

    vi.stubGlobal('window', page);
    vi.stubGlobal('sessionStorage', tab);
    // The browser tells the first window what the second one wrote.
    for (let i = 0; i < device.length; i += 1) page.dispatchEvent(Object.assign(new Event('storage'), { key: device.key(i) }));
    await settle();
    first.book.setCaption(`mem:${HARBOR}`, 'Sardines.');
    await first.close();
    const atlas = await connect('ana');
    expect(atlas.shows).toEqual(['Lisbon', { [BEACH]: 'We swam until dark.', [HARBOR]: 'Sardines.' }]);
    await atlas.close();
  });

  it('is in the headset too', async () => {
    draft('Lisbon', { [BEACH]: 'We swam until dark.' });
    await approve('ana');
    const { current, unmount } = use(useXRStory);
    await vi.waitFor(() => expect(current().status).toBe('ready'));
    const { draftScope } = (current() as Extract<ReturnType<typeof current>, { status: 'ready' }>).story;
    expect(readBook(draftScope!)).toMatchObject({ title: 'Lisbon', entries: [{ id: `mem:${BEACH}`, caption: 'We swam until dark.' }] });
    unmount();
  });

  it('is not lost when the device has no room, or does not let Atlas keep anything', async () => {
    draft('Lisbon', { [BEACH]: 'We swam until dark.' });
    draftBefore('', { [HARBOR]: 'Sardines.' });
    const left = device.text;
    device.full = true;
    let atlas = await connect('ana');
    expectNothing(atlas);
    await atlas.close();
    expect(device.text).toBe(left);

    vi.stubGlobal('localStorage', new Proxy({}, { get() { throw new Error('SecurityError'); } }));
    atlas = await connect('ana');
    expectNothing(atlas);
    await atlas.close();

    device.full = false;
    vi.stubGlobal('localStorage', device);
    atlas = await connect('ana');
    expect(atlas.shows).toEqual(['Lisbon', { [BEACH]: 'We swam until dark.', [HARBOR]: 'Sardines.' }]);
    await atlas.close();
  });
});

describe('Atlas does not show a scrapbook', () => {
  /** They see nothing of it, and it stays where it is. */
  async function staysUnseen(account: string, memory?: string, files?: ImportedFile[]) {
    const before = device.text;
    const atlas = await connect(account, memory, files);
    expectNothing(atlas);
    await atlas.close();
    expect(device.text).toBe(before);
  }

  it('of another person at the same Memory, who still finds it', async () => {
    draft('Private title', { [BEACH]: 'Private words', [HARBOR]: '' });
    draftBefore('Private title', { [TOWER]: 'Private words' });
    await staysUnseen('bea');
    const ana = await connect('ana');
    expect(ana.shows).toEqual(['Private title', { [BEACH]: 'Private words', [HARBOR]: '', [TOWER]: 'Private words' }]);
    await ana.close();
    // Nor does Bea see it once it is in the scrapbook of today.
    const bea = await connect('bea');
    expectNothing(bea);
    await bea.close();
  });

  it('of their own at another Memory', async () => {
    draft('Private title', { [BEACH]: 'Private words' });
    draftBefore('Private title', { [TOWER]: 'Private words' });
    await staysUnseen('ana', CABIN);
  });

  it('of another person whose memory has the same id, from a server that only counts', async () => {
    for (const id of [FIRST, FIRST_IN_FULL]) {
      draft('Private title', { [id]: 'Private words' }, {}, filed(undefined, `${COUNTED}/api`));
      draftBefore('Private title', { [id]: 'Private words' }, filed(undefined, `${COUNTED}/api`));
    }
    await staysUnseen('bea', COUNTED);
  });

  it('to whoever comes next, when the approval ended or another one took its place before Memory answered', async () => {
    draft('Private title', { [BEACH]: 'Private words' });
    draftBefore('Private title', { [TOWER]: 'Private words' });
    // Without an approval, the scrapbook of all who sign in with this address opens.
    meanwhile = () => sessionStorage.removeItem('atlas.history.grant');
    await staysUnseen('ana');
    meanwhile = () => approve('bea');
    await staysUnseen('ana');
    meanwhile = () => {};
    const ana = await connect('ana');
    expect(ana.shows).toEqual(['Private title', { [BEACH]: 'Private words', [TOWER]: 'Private words' }]);
    await ana.close();
  });

  it('of the person whose journey they opened as a file, or of somebody who opened theirs', async () => {
    const journey = [importText('lisbon.story.json', JSON.stringify({
      schema: 'companion.atlas/story@1', id: 'lisbon', title: 'Lisbon', scenes: [],
      items: [{ id: `mem:${BEACH}`, type: 'marker', title: 'Beach', time: { at: '2026-05-10T15:00:00Z' }, position: { lat: 50, lon: 10 } }],
    }))];
    draft('Private title', { [BEACH]: 'Private words' });
    await staysUnseen('bea', HOME, journey);

    newDevice();
    const bea = await connect('bea', HOME, journey);
    bea.book.setTitle('Private title');
    bea.book.setCaption(`mem:${BEACH}`, 'Private words');
    await settle();
    expect(bea.shows).toEqual(['Private title', { [BEACH]: 'Private words' }]);
    await bea.close();
    await staysUnseen('ana');

    // Version 0.3.4 did not note that the beach is from a file.
    newDevice();
    draftBefore('Private title', { [LAKE]: 'Private words', [BEACH]: 'Private words' });
    await staysUnseen('ana');
  });

  it('of those who sign in with an address', async () => {
    // As version 1.0.0 named it. With another name, it would look like the draft of an approval.
    expect(filed(null)).toBe('memory:atlas.position.v1.1afzm8aipdru2');
    draft('Private title', { [BEACH]: 'Private words' }, {}, filed(null));
    draftBefore('Private title', { [TOWER]: 'Private words' }, filed(null));
    // A Memory can have another address at home, and each account there a draft of its own.
    for (const [address, ...account] of [['https://nas.example.com/api'], [`${HOME}/api`, 'account1']] as [string, ...string[]][]) {
      draft('Private title', { [BEACH]: 'Private words' }, {}, filed(null, address, ...account));
      device.setItem(`atlas.layers.v1:${[address, ...account].join(' ')}`, '[]');
    }
    // The headset view has no layers.
    device.setItem('atlas.memory.address.v1', 'https://vr.example.com/api');
    draft('Private title', { [BEACH]: 'Private words' }, {}, filed(null, 'https://vr.example.com/api'));
    await staysUnseen('ana');
  });

  it('that does not say whose it is', async () => {
    draft('Private title', {}, { entries: [{ id: 'draw-note-1a2b3c4d', caption: 'Private words' }] });
    for (const text of ['{oops', 'null', '[]', '7', '{"entries":[null,{"id":7}],"title":5}']) device.setItem(`atlas.scrapbook.v2:${filed()}`, text);
    // Before version 0.3.1 all Memories had one draft together.
    draftBefore('Private title', { [BEACH]: 'Private words' }, 'memory:companion-memory');
    await staysUnseen('ana');
  });
});
