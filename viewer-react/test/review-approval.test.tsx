/**
 * An approval in Companion while the phone app is signed in to a Memory. The review of room visits only borrows it, and
 * the app stays signed in. On the connect screen the approval takes the place of the sign-in.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { forgetHistoryGrant, hasHistoryGrant } from '../src/auth/historyGrant.js';
import { forgetMemoryConnection, nativeMemoryUrl, restoreNativeMemoryConnection } from '../src/memory/auth.js';
import type { ExplorerOptions } from '../src/spatial/explorer.js';
import { SpatialVisits } from '../src/spatial/SpatialVisits.js';
import { ConnectMemorySheet } from '../src/ui/ConnectMemorySheet.js';
import { all, click, mount, words } from './mount.js';

const MEMORY = 'https://memory.example.com/api';
const APPROVED = 'https://other-memory.example.com';
const PORTAL = 'https://hub.ci.computer/api/auth/device';

const explorer = vi.hoisted(() => ({ shown: [] as unknown[] }));
vi.mock('../src/spatial/explorer.js', () => ({
  mountExplorer: (_root: unknown, options: unknown) => { explorer.shown.push(options); return () => {}; },
}));

let secure: Map<string, string>;
let asked: string[];
beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const location = Object.assign(new URL('https://localhost/#spatial'), { assign: vi.fn() });
  const window = Object.assign(new EventTarget(), { location, setInterval, clearInterval, setTimeout, clearTimeout, top: null as unknown });
  window.top = window;
  vi.stubGlobal('window', window);
  vi.stubGlobal('location', location);
  vi.stubGlobal('history', { state: null, replaceState: vi.fn() });
  vi.stubGlobal('document', new EventTarget());
  const tab = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => tab.get(key) ?? null, setItem: (key: string, value: string) => { tab.set(key, value); },
    removeItem: (key: string) => { tab.delete(key); },
  });
  secure = new Map([['atlas.memory.key', JSON.stringify({ memoryUrl: MEMORY, key: 'device-key' })]]);
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android', Plugins: { SecureStoragePlugin: {
    get: async ({ key }: { key: string }) => ({ value: secure.get(key) ?? '' }),
    set: async ({ key, value }: { key: string; value: string }) => { secure.set(key, value); return { value: true }; },
    remove: async ({ key }: { key: string }) => ({ value: secure.delete(key) }),
  } } });
  asked = [];
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const url = String(input);
    asked.push(`${init.method ?? 'GET'} ${url}`);
    if (url === `${PORTAL}/code`) return Response.json({ device_code: 'device-test', user_code: 'ABCD-1234', expires_in: 300, interval: 1,
      verification_uri_complete: 'https://hub.ci.computer/device?user_code=ABCD-1234' });
    if (url === `${PORTAL}/token`) return Response.json({ access_token: 'approved', refresh_token: 'r', expires_in: 3600, token_type: 'Bearer' });
    if (url.includes('/users/me/apps')) return Response.json({ apps: [{ slug: 'ci-memory', url: APPROVED }] });
    return new Response(null, { status: 204 });
  });
  explorer.shown = [];
  await restoreNativeMemoryConnection();
});
afterEach(async () => {
  forgetHistoryGrant();
  await forgetMemoryConnection();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Goes from this screen to an approval in Companion, and there says yes. */
async function approve(screen: ReactElement, ...path: string[]) {
  const { page, unmount } = mount(screen);
  for (const name of [...path, 'Connect with Companion']) {
    click(all(page, 'button').find((button) => words(button).trim() === name)!);
  }
  await vi.waitFor(() => expect(hasHistoryGrant()).toBe(true), 5000);
  return unmount;
}
const identity = () => (explorer.shown.at(-1) as ExplorerOptions).identity();

it('is for the review of room visits only, and the app stays signed in', async () => {
  const leave = await approve(<SpatialVisits hash="#spatial"/>, 'Sign in or switch account');
  await vi.waitFor(() => expect(explorer.shown).toHaveLength(2));
  expect(await identity()).toMatchObject({ api: `${APPROVED}/api`, bearer: 'approved' });
  leave();
  expect(asked).not.toContain(`DELETE ${MEMORY}/keys/current`);
  expect(nativeMemoryUrl()).toBe(MEMORY);
  expect(secure.has('atlas.memory.key')).toBe(true);

  // The review knows it again the next time.
  const { unmount } = mount(<SpatialVisits hash="#spatial"/>);
  expect(await identity()).toMatchObject({ api: `${APPROVED}/api`, bearer: 'approved' });
  unmount();
});

it('takes the place of the sign-in on the connect screen', async () => {
  const leave = await approve(<ConnectMemorySheet changing onClose={() => {}}/>);
  await vi.waitFor(() => expect(window.location.assign).toHaveBeenCalledOnce());
  leave();
  expect(asked).toContain(`DELETE ${MEMORY}/keys/current`);
  expect(nativeMemoryUrl()).toBeUndefined();
});
