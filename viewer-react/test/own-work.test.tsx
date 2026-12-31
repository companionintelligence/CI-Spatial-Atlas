/**
 * Two people who share a device and a Memory. What one of them makes is not there for the other one, stays when they
 * disconnect, and is theirs again when they are back. What version 1.0.0 kept for the Memory goes to nobody unasked.
 */
import type { Story } from '@companion-atlas/story';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readItems, writeItems } from '../src/authoring/persist.js';
import { approvedHistoryMemory, awaitHistoryGrant } from '../src/auth/historyGrant.js';
import { readLayers, writeLayers } from '../src/layers/store.js';
import { accountOf, workScope } from '../src/memory/account.js';
import { forgetMemoryConnection, restoreNativeMemoryConnection, storeMemoryCredentials, storeMemoryToken } from '../src/memory/auth.js';
import { memoryGraphQL, type MemorySource } from '../src/memory/client.js';
import { readScenes, writeScenes } from '../src/scenes/persist.js';
import { keyFor as bookKey, readBook } from '../src/scrapbook/book.js';
import { disconnectMemory } from '../src/story/disconnectMemory.js';
import { earlierHandoffScope, localHandoffScope } from '../src/story/localHandoff.js';
import { earlierWork, inWords, leaveEarlierWork, takeApprovedDraft, takeEarlierWork } from '../src/story/ownWork.js';
import { ConnectMemorySheet } from '../src/ui/ConnectMemorySheet.js';
import { DisconnectMemory } from '../src/ui/DisconnectMemory.js';
import { EarlierWork } from '../src/ui/EarlierWork.js';
import { StoryLoadError } from '../src/ui/StoryLoadError.js';
import { all, click, mount, settle, words } from './mount.js';

const MEMORY = 'https://memory.example.com/api';
const PORTAL = 'https://hub.ci.computer';
const base = { id: 'companion-memory' } as Story;

class WebStorage {
  /** The device takes nothing more. */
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
  get text() { return JSON.stringify([...this.values]); }
}
let local: WebStorage;

const location = () => Object.assign(new URL('https://atlas.ci.computer/'), { reload: vi.fn(), replace: vi.fn(), assign: vi.fn() });
beforeEach(() => {
  local = new WebStorage();
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', new WebStorage());
  vi.stubGlobal('location', location());
  vi.stubGlobal('window', { location: globalThis.location });
});
afterEach(async () => {
  await forgetMemoryConnection();
  vi.unstubAllGlobals();
});

/** A sign-in as Memory and Companion make them: a token that names the account, and is another one each time. */
let signIns = 0;
const signInOf = (account: string) =>
  ['e30', btoa(JSON.stringify({ sub: account, jti: signIns += 1 })).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''), 'x'].join('.');
const as = (account: string): MemorySource => {
  const token = signInOf(account);
  storeMemoryToken(MEMORY, token);
  return { url: MEMORY, token };
};

const note = (text: string) => ({ id: `draw-note-${text}`, type: 'note' as const, text, position: { lat: 0, lon: 0 }, source: { kind: 'manual' } });
const scene = (title: string) => ({ id: `atlas-scene-${title}`, title });
const layer = (name: string, order = 0) => ({ id: name, name, format: 'xyz' as const, url: `https://tiles.example/${name}/{z}/{x}/{y}.png`, visible: true, opacity: 1, order });
const book = (title: string, more: object = {}) =>
  JSON.stringify({ title, entries: [{ id: 'memory-1', caption: `Words for ${title}` }], travel: [], curated: false, joined: {}, ...more });

/** Somebody draws, writes a scene, adds a layer and collects. */
function make(name: string, work: string, draft: string) {
  writeItems(work, [note(name)] as never);
  writeScenes(work, { scenes: [scene(name)] });
  writeLayers(work, [layer(name)]);
  local.setItem(bookKey(draft), book(name));
}
const placesOf = (memory: MemorySource): [string, string] => [workScope(memory)!, localHandoffScope(base, 'memory', memory)];
/** What somebody sees in the four places. */
const seen = (memory: MemorySource) => {
  const [work, draft] = placesOf(memory);
  return [readItems(work).map((item) => (item as { text?: string }).text), readScenes(work).scenes.map(({ title }) => title),
    readLayers(work).map(({ name }) => name), readBook(draft).title];
};
const NOTHING = [[], [], [], ''];
const all4 = (name: string) => [[name], [name], [name], name];

const button = (page: Parameters<typeof all>[0], name: string) => all(page, 'button').find((node) => words(node).trim() === name)!;
const press = async (page: Parameters<typeof all>[0], name: string) => { click(button(page, name)); await settle(); };

describe('two accounts at one Memory on one device', () => {
  it('keeps the drawings, scenes, layers and scrapbook of each apart, and there for when they are back', async () => {
    make('Ana', ...placesOf(as('ana')));
    await disconnectMemory();
    const bea = as('bea');
    expect(seen(bea)).toEqual(NOTHING);
    make('Bea', ...placesOf(bea));
    await disconnectMemory();
    expect(seen(as('ana'))).toEqual(all4('Ana'));
    expect(seen({ ...as('bea'), url: `${MEMORY}/` })).toEqual(all4('Bea'));
  });

  it('writes neither the account nor the sign-in into the names it keeps things under', () => {
    const ana = as('ana@example.com');
    make('Ana', ...placesOf(ana));
    expect(local.text).not.toMatch(/ana@example|e30/);
  });

  it('knows an API key and the session of a browser from a person', () => {
    expect(accountOf({ url: MEMORY, apiKey: 'key' })).toBe('unnamed');
    expect(accountOf({ url: MEMORY })).toBe('unnamed');
    expect(accountOf({ url: MEMORY, token: 'not-a-token' })).toBe('unnamed');
    expect(accountOf(as('ana'))).not.toBe('unnamed');
  });

  it('waits on a phone until Memory has said whose key it is, and still knows it after a disconnect', async () => {
    const { url } = phoneApp('ana');
    await restoreNativeMemoryConnection();
    expect(workScope({ url })).toBeNull();
    await memoryGraphQL({ url }, '{ me { id } }', {});
    const own = workScope({ url });
    expect(own).toBe(workScope({ url, token: signInOf('ana') }));
    await forgetMemoryConnection();
    expect(workScope({ url })).toBe(own);
  });
});

/** The phone app with the key of a sign-in. When Memory answers, it says whose key that is. */
function phoneApp(account: string) {
  const url = 'https://phone-memory.example.com/api';
  const secrets = new Map([['atlas.memory.key', JSON.stringify({ memoryUrl: url, key: account })]]);
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins: { SecureStoragePlugin: {
    get: async ({ key }: { key: string }) => ({ value: secrets.get(key) ?? '' }),
    set: async ({ key, value }: { key: string; value: string }) => { secrets.set(key, value); return { value: true }; },
    remove: async ({ key }: { key: string }) => { secrets.delete(key); return { value: true }; },
  } } });
  const app = {
    url,
    secrets,
    memory: 'there' as 'there' | 'out of reach' | 'ending the sign-in',
    /** Until then a new token is on its way. */
    slow: Promise.resolve(),
    /** A start of Atlas, which knows only what the phone has kept. */
    async start() {
      vi.resetModules();
      await (await import('../src/memory/auth.js')).restoreNativeMemoryConnection();
      await (await import('../src/memory/client.js')).memoryGraphQL({ url }, '{ me { id } }', {}).catch(() => undefined);
      return {
        ...await import('../src/auth/deviceKey.js'), ...await import('../src/memory/account.js'),
        ...await import('../src/ui/ConnectMemorySheet.js'), ...await import('../src/ui/StoryLoadError.js'),
      };
    },
  };
  vi.stubGlobal('fetch', async (address: string, { headers }: { headers?: Record<string, string> } = {}) => {
    if (app.memory === 'out of reach') throw new TypeError('Failed to fetch');
    if (app.memory === 'ending the sign-in') return new Response('{}', { status: 401 });
    if (!String(address).endsWith('/keys/access-token')) return Response.json({ data: {} });
    const token = signInOf(headers!['x-api-key']!);
    await app.slow;
    return Response.json({ token, expiresIn: 300 });
  });
  return app;
}

describe('a later start on a phone', () => {
  type Atlas = Awaited<ReturnType<ReturnType<typeof phoneApp>['start']>>;
  const problem = (error: string) => ({ StoryLoadError: Problem }: Atlas, url: string) => <Problem memoryUrl={url} error={error}/>;
  const sheet = ({ ConnectMemorySheet: Sheet }: Atlas) => <Sheet onClose={() => {}}/>;

  it.each([
    ['its Memory is out of reach', 'out of reach' as const, problem('Couldn’t reach Companion Memory.')],
    ['Memory has ended the sign-in', 'ending the sign-in' as const, problem('Your sign-in to this Memory has ended. Sign in again.')],
    ['the sample trip covers the connection', 'out of reach' as const, sheet],
  ])('asks what becomes of their work before it disconnects, also when %s', async (_, memory, screen) => {
    const phone = phoneApp('ana');
    const ana = { url: phone.url, token: signInOf('ana') };
    const own = (await phone.start()).workScope({ url: phone.url })!;
    writeItems(own, [note('Our camp')] as never);
    writeItems(phone.url, [note('From 1.0.0')] as never);
    leaveEarlierWork(ana);

    phone.memory = memory;
    const { page, unmount } = mount(screen(await phone.start(), phone.url));
    await press(page, 'Disconnect');
    expect(words(page)).toMatch(/This device\s+has\s+1 drawing\s+that you made/);
    await press(page, 'Keep it and disconnect');
    await vi.waitFor(() => expect(phone.secrets.size).toBe(0));
    unmount();
    expect(readItems(own)).toHaveLength(1);
    expect(local.text).not.toContain('atlas.memory.');
    // As the question about the earlier work says, it comes again then.
    expect(earlierWork(ana)).not.toBeNull();
  });

  it('takes nobody for the last person after the next one has signed in', async () => {
    const phone = phoneApp('ana');
    const { deviceToken, saveDeviceKey, workScope: drawnFor } = await phone.start();
    let answer!: () => void;
    phone.slow = new Promise((resolve) => { answer = resolve; });
    // Memory is still renewing Ana's token while Bea signs in over her map, which is drawn again after that.
    const late = deviceToken(phone.url, await deviceToken(phone.url) ?? undefined).catch(() => null);
    await settle();
    await saveDeviceKey(phone.url, 'bea');
    answer();
    await late;
    expect(drawnFor({ url: phone.url })).toBe(workScope({ url: phone.url, token: signInOf('ana') }));

    phone.memory = 'out of reach';
    expect((await phone.start()).workScope({ url: phone.url })).toBeNull();
    phone.memory = 'there';
    expect((await phone.start()).workScope({ url: phone.url })).toBe(workScope({ url: phone.url, token: signInOf('bea') }));
    // Not by name.
    expect(local.text).not.toMatch(/ana|bea|e30/);
  });
});

describe('an approval in Companion', () => {
  /** The same person can approve again: after they closed the tab, or once the approval has run out. */
  const approve = async (account: string) => {
    vi.stubGlobal('sessionStorage', new WebStorage());
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url) === `${PORTAL}/api/auth/device/token`) {
        return Response.json({ access_token: signInOf(account), refresh_token: 'r', expires_in: 3600, token_type: 'Bearer' });
      }
      return Response.json({ apps: [{ slug: 'ci-memory', url: 'https://memory.example.com/' }] });
    });
    await awaitHistoryGrant({ deviceCode: 'd', userCode: 'c', verificationUrl: PORTAL, intervalSeconds: 0.001, expiresAt: Date.now() + 5000 });
    return approvedHistoryMemory();
  };
  const approval = () => JSON.parse(sessionStorage.getItem('atlas.history.grant')!).draftScope as string;

  it('has its scrapbook and drawings again after the next approval of the same account, and not of another one', async () => {
    make('Ana', ...placesOf(await approve('ana')));
    expect(seen(await approve('bea'))).toEqual(NOTHING);
    expect(seen(await approve('ana'))).toEqual(all4('Ana'));
  });

  it('goes on with the scrapbook that version 1.0.0 kept for it', async () => {
    const ana = await approve('ana');
    local.setItem(bookKey(earlierHandoffScope(MEMORY, approval())), book('Porto'));
    await takeApprovedDraft(ana);
    expect(readBook(localHandoffScope(base, 'memory', ana)).title).toBe('Porto');
    expect(local.text.match(/Words for Porto/g)).toHaveLength(1);
  });

  it('keeps to itself when it names nobody', async () => {
    vi.stubGlobal('btoa', () => 'opaque');
    const [first, second] = [localHandoffScope(base, 'memory', await approve('ana')), localHandoffScope(base, 'memory', await approve('ana'))];
    expect(first).not.toBe(second);
  });
});

describe('what version 1.0.0 kept under the address alone', () => {
  const EARLIER = earlierHandoffScope(MEMORY);
  beforeEach(() => make('Trip', MEMORY, EARLIER));

  it('is what that version wrote', () => {
    // Without this test a change of the names would leave people's work behind without anybody noticing.
    for (const name of ['drawn.v1:https://memory.example.com/api', 'scenes.v1:https://memory.example.com/api',
      'layers.v1:https://memory.example.com/api', 'scrapbook.v2:memory:atlas.position.v1.1afzm8aipdru2']) {
      expect(local.getItem(`atlas.${name}`)).toContain('Trip');
    }
  });

  it('is nobody’s until somebody says that it is theirs', async () => {
    const bea = as('bea');
    expect(seen(bea)).toEqual([[], [], [], '']);
    expect(inWords(earlierWork(bea)!)).toBe('1 drawing, 1 scene, 1 map layer and a scrapbook draft');

    const { page, unmount } = mount(<EarlierWork memory={bea}/>);
    expect(words(page)).toMatch(/Is this your work\?.*This browser\s+has\s+1 drawing/s);
    await press(page, 'No');
    expect(words(page)).toBe('');
    unmount();
    expect(earlierWork(as('bea'))).toBeNull();
    expect(seen(bea)).toEqual(NOTHING);

    const ana = as('ana');
    const theirs = mount(<EarlierWork memory={ana}/>);
    await press(theirs.page, 'Yes, it’s mine');
    expect(window.location.reload).toHaveBeenCalledOnce();
    theirs.unmount();
    expect(seen(ana)).toEqual(all4('Trip'));
    expect([earlierWork(ana), earlierWork(as('bea')), readItems(MEMORY)]).toEqual([null, null, []]);
  });

  it('asks again at the next start when somebody closes the question, and after they disconnect', async () => {
    const { page, unmount } = mount(<EarlierWork memory={as('bea')}/>);
    click(all(page, 'button').find((node) => node.props['aria-label'] === 'Close')!);
    await settle();
    unmount();
    expect(earlierWork(as('bea'))).not.toBeNull();

    const again = mount(<EarlierWork memory={as('bea')}/>);
    await press(again.page, 'No');
    again.unmount();
    const leave = mount(<DisconnectMemory/>);
    await press(leave.page, 'Disconnect');
    await vi.waitFor(() => expect(window.location.replace).toHaveBeenCalled());
    leave.unmount();
    expect(earlierWork(as('bea'))).not.toBeNull();
  });

  it('asks again after a disconnect in a tab that has no sign-in any more, too', async () => {
    leaveEarlierWork(as('bea'));
    vi.stubGlobal('sessionStorage', new WebStorage());
    const { page, unmount } = mount(<StoryLoadError memoryUrl={MEMORY} error="Companion Memory returned HTTP 401. Sign in to Companion Memory and reconnect Atlas."/>);
    await press(page, 'Disconnect');
    await vi.waitFor(() => expect(window.location.replace).toHaveBeenCalledOnce());
    unmount();
    expect(earlierWork(as('bea'))).not.toBeNull();
  });

  it('comes beside what the account has made since, with the drafts of version 0.3.4', async () => {
    local.setItem(`atlas.scrapbook.v1:${EARLIER}`, JSON.stringify({ title: 'Lisbon', memoryIds: ['memory-2'] }));
    local.setItem(bookKey(EARLIER), book('Trip', { joined: { [`${EARLIER}/memory-2`]: '' } }));
    const ana = as('ana');
    make('Since', ...placesOf(ana));
    expect(await takeEarlierWork(ana)).toBe(true);
    const [work, draft] = placesOf(ana);
    // Each of the two layers was the lowest one, so their names decide which is now.
    expect(seen(ana)).toEqual([['Trip', 'Since'], ['Trip', 'Since'], ['Since', 'Trip'], 'Since']);
    // What came from that draft once does not come again.
    expect(readBook(draft).joined).toEqual({ [`${draft}/memory-2`]: '' });
    expect(local.getItem(`atlas.scrapbook.v1:${draft}`)).toContain('Lisbon');
    expect(local.text).not.toContain(EARLIER);
    expect(work).not.toBe(MEMORY);
  });

  it('has the layers as they were, without those that were removed then', async () => {
    writeLayers(null, [layer('Signed out'), layer('Trip', 1)]);
    writeLayers(MEMORY, [layer('Signed out'), layer('Ours', 1)]);
    const ana = as('ana');
    expect(readLayers(workScope(ana)).map(({ name }) => name)).toEqual(['Signed out', 'Trip']);
    expect(earlierWork(ana)).toMatchObject({ layers: 1 });
    await takeEarlierWork(ana);
    expect(readLayers(workScope(ana)).map(({ name }) => name)).toEqual(['Signed out', 'Ours']);
  });

  it('stays where it is when there is no room, and says so', async () => {
    const ana = as('ana');
    local.full = true;
    const { page, unmount } = mount(<EarlierWork memory={ana}/>);
    await press(page, 'Yes, it’s mine');
    expect(words(page)).toContain('There is not enough room');
    expect(window.location.reload).not.toHaveBeenCalled();
    expect(readItems(MEMORY)).toHaveLength(1);
    local.full = false;
    await press(page, 'Yes, it’s mine');
    expect(window.location.reload).toHaveBeenCalledOnce();
    unmount();
    expect(seen(ana)).toEqual(all4('Trip'));
  });

  it('asks nothing when there is nothing in it', () => {
    vi.stubGlobal('localStorage', local = new WebStorage());
    writeItems(MEMORY, []);
    writeLayers(null, [layer('Signed out')]);
    writeLayers(MEMORY, [layer('Signed out')]);
    expect(earlierWork(as('ana'))).toBeNull();
    // An older draft that no version has opened since counts too.
    local.setItem(`atlas.scrapbook.v1:${EARLIER}`, JSON.stringify({ title: '', memoryIds: ['memory-2'] }));
    expect(inWords(earlierWork(as('ana'))!)).toBe('a scrapbook draft');
  });
});

describe('disconnecting', () => {
  it('asks what becomes of their work first, and leaves it alone unless they delete it', async () => {
    const ana = as('ana');
    make('Ana', ...placesOf(ana));
    make('Bea', ...placesOf(as('bea')));
    storeMemoryToken(MEMORY, ana.token!);
    const { page, unmount } = mount(<DisconnectMemory/>);
    await press(page, 'Disconnect');
    expect(words(page)).toMatch(/This browser\s+has\s+1 drawing, 1 scene, 1 map layer and a scrapbook draft\s+that you made/);
    expect(window.location.replace).not.toHaveBeenCalled();
    await press(page, 'Keep it and disconnect');
    await vi.waitFor(() => expect(window.location.replace).toHaveBeenCalledOnce());
    unmount();
    expect(seen(ana)).toEqual(all4('Ana'));

    storeMemoryToken(MEMORY, ana.token!);
    const again = mount(<DisconnectMemory/>);
    await press(again.page, 'Disconnect');
    await press(again.page, 'Delete it and disconnect');
    await vi.waitFor(() => expect(window.location.replace).toHaveBeenCalledTimes(2));
    again.unmount();
    expect(seen(ana)).toEqual(NOTHING);
    expect(seen(as('bea'))).toEqual(all4('Bea'));
  });

  it('asks nothing of somebody who made nothing here', async () => {
    as('ana');
    make('Bea', ...placesOf({ url: MEMORY, token: signInOf('bea') }));
    const { page, unmount } = mount(<DisconnectMemory/>);
    await press(page, 'Disconnect');
    await vi.waitFor(() => expect(window.location.replace).toHaveBeenCalledOnce());
    unmount();
  });

  it('asks in the sheet of a Memory address as well, and says who sees the work of a connection without an account', async () => {
    vi.stubGlobal('location', Object.assign(new URL(`https://atlas.ci.computer/?memory=${MEMORY}`), { replace: vi.fn() }));
    vi.stubGlobal('window', { location: globalThis.location });
    storeMemoryCredentials(MEMORY, { apiKey: 'key' });
    make('Kiosk', ...placesOf({ url: MEMORY, apiKey: 'key' }));
    const { page, unmount } = mount(<ConnectMemorySheet connectedUrl={MEMORY} onClose={() => {}}/>);
    await press(page, 'Disconnect from this server');
    expect(words(page)).toContain('everyone who connects here the same way sees it');
    expect(sessionStorage.getItem('atlas.memory.auth')).not.toBeNull();
    await press(page, 'Delete it and disconnect');
    expect(sessionStorage.getItem('atlas.memory.auth')).toBeNull();
    expect(local.text).not.toContain('Kiosk');
    expect(window.location.replace).toHaveBeenCalledWith('https://atlas.ci.computer/');
    unmount();
  });

  it('asks about the work of a session that the browser keeps, when its Memory does not open', async () => {
    make('Kiosk', ...placesOf({ url: MEMORY }));
    const { page, unmount } = mount(<StoryLoadError memoryUrl={MEMORY} error="Couldn’t reach Companion Memory."/>);
    await press(page, 'Disconnect');
    expect(words(page)).toMatch(/1 drawing, 1 scene, 1 map layer and a scrapbook draft.*everyone who connects here the same way sees it/s);
    await press(page, 'Delete it and disconnect');
    await vi.waitFor(() => expect(window.location.replace).toHaveBeenCalledOnce());
    unmount();
    expect(local.text).not.toContain('Kiosk');
  });

  it.each([
    ['&token=SECRET', ''], ['#token=SECRET', ''], ['#apiKey=SECRET&spatial', '#spatial'],
  ])('takes a sign-in out of the address that the tab could not keep: %s', async (signIn, left) => {
    vi.stubGlobal('location', Object.assign(new URL(`https://atlas.ci.computer/?memory=${MEMORY}${signIn}`), { replace: vi.fn() }));
    vi.stubGlobal('window', { location: globalThis.location });
    const { page, unmount } = mount(<ConnectMemorySheet connectedUrl={MEMORY} onClose={() => {}}/>);
    await press(page, 'Disconnect from this server');
    unmount();
    expect(window.location.replace).toHaveBeenCalledWith(`https://atlas.ci.computer/${left}`);
  });
});
