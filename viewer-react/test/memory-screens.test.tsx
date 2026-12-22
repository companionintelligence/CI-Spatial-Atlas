/**
 * What each connection screen offers. A person must always find a way on and a way out: no button
 * that leads nowhere, and Disconnect wherever a sign-in is kept.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { beginHistoryGrant, cancelHistoryApproval } from '../src/auth/historyGrant.js';
import { forgetMemoryConnection, restoreNativeMemoryConnection } from '../src/memory/auth.js';
import { SAVED_SIGN_IN_LATE } from '../src/story/useStory.js';
import { ClearDeviceData } from '../src/ui/ClearDeviceData.js';
import { ConnectMemorySheet } from '../src/ui/ConnectMemorySheet.js';
import { MemoryConnection } from '../src/ui/MemoryConnection.js';
import { StoryLoadError } from '../src/ui/StoryLoadError.js';

const MEMORY = 'https://memory.example.com/api';

const storage = (values = new Map<string, string>()) => ({
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => { values.set(key, value); },
  removeItem: (key: string) => { values.delete(key); },
});

const openAt = (href: string) => {
  const location = new URL(href);
  vi.stubGlobal('window', { location });
  vi.stubGlobal('location', location);
};

/** The phone app, with what its secure storage holds. */
const phone = (saved: Record<string, string> = {}) => {
  openAt('capacitor://localhost/');
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    Plugins: { SecureStoragePlugin: {
      get: async ({ key }: { key: string }) => ({ value: saved[key] ?? '' }),
      set: async () => ({ value: true }),
      remove: async () => ({ value: true }),
    } },
  });
  return restoreNativeMemoryConnection();
};
const signedIn = { 'atlas.memory.key': JSON.stringify({ memoryUrl: MEMORY, key: 'device-key' }) };

/** The names of the buttons and links, in order. */
const choices = (screen: ReactElement) =>
  [...renderToStaticMarkup(screen).matchAll(/<(button|a|summary)\b[^>]*>(.*?)<\/\1>/gs)]
    .map(([, , inside]) => inside!.replace(/<[^>]+>/g, '').replace(/↗/g, '').trim())
    .filter(Boolean);

beforeEach(() => {
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('localStorage', storage());
  openAt('https://atlas.ci.computer/');
});

afterEach(async () => {
  cancelHistoryApproval();
  await forgetMemoryConnection();
  vi.unstubAllGlobals();
});

describe('a Memory that does not open', () => {
  const refused = <StoryLoadError error="Companion Memory returned HTTP 401" memoryUrl={MEMORY}/>;

  it('can be signed in to again, changed or left on a phone that keeps its sign-in', async () => {
    await phone(signedIn);
    expect(choices(refused)).toEqual([
      'Sign in to Companion Memory', 'Try again', 'Change connection', 'Disconnect', 'Explore the sample trip',
      'Account options', 'Delete my account',
    ]);
  });

  it('can be left when its approval has ended, and points to both accounts', () => {
    const ended = <StoryLoadError error="Companion history approval expired. Connect again." memoryUrl={MEMORY} historyScope/>;
    expect(choices(ended)).toEqual([
      'Renew approval', 'Disconnect', 'Explore the sample trip',
      'Manage or delete an account', 'Your Companion account', 'Your account on this Memory',
    ]);
  });

  it('says why a Memory may refuse an approval, instead of asking for another one', () => {
    const tooOld = <StoryLoadError error="Companion Memory returned HTTP 401. Sign in to Companion Memory and reconnect Atlas."
      memoryUrl={MEMORY} historyScope/>;
    expect(renderToStaticMarkup(tooOld)).toContain('older than Companion Memory v2026.12.15, or you have no account on it yet');
    expect(choices(tooOld).slice(0, 3)).toEqual(['Try again', 'Change connection', 'Disconnect']);
    // Companion itself refusing it is another matter: the approval has ended.
    const ended = <StoryLoadError error="Companion could not resolve your approved Memory (HTTP 401)." memoryUrl={MEMORY} historyScope/>;
    expect(choices(ended)[0]).toBe('Renew approval');
  });

  it('asks for the choice that is missing, not for a renewal', () => {
    const error = 'No single approved Companion Memory is available. Connect again and select one Memory.';
    const unchosen = <StoryLoadError error={error} historyScope/>;
    expect(renderToStaticMarkup(unchosen)).toContain(error);
    expect(renderToStaticMarkup(unchosen)).not.toContain('needs to be renewed');
    expect(choices(unchosen)[0]).toBe('Renew approval');
  });

  it('offers no connection where Atlas cannot make one', () => {
    vi.stubGlobal('isTauri', true);
    expect(choices(<StoryLoadError error="Couldn’t load this story"/>)).toEqual(['Try again', 'Explore the sample trip']);
    expect(choices(refused)).toEqual(['Try again', 'Disconnect', 'Explore the sample trip']);
  });
});

describe('a phone that has not opened its saved sign-in yet', () => {
  it('says so and can still go on, instead of showing the sample as theirs', async () => {
    await phone();
    expect(choices(<StoryLoadError error={SAVED_SIGN_IN_LATE}/>)).toEqual(['Try again', 'Disconnect', 'Explore the sample trip']);
  });
});

describe('the connect sheet', () => {
  const sheet = <ConnectMemorySheet onClose={() => {}}/>;

  it('says what a Memory is, where to get one, and how to do without', () => {
    expect(renderToStaticMarkup(sheet)).toContain('Atlas works without it');
    expect(choices(sheet)).toEqual([
      'Connect with Companion', 'Not now', 'Get Companion Memory', 'Use a Memory address instead',
    ]);
  });

  it('has only the address form on a copy of Atlas that Companion does not answer, such as on a Hub', () => {
    openAt('https://atlas.my-hub.example/');
    expect(choices(sheet)).toEqual(['let this copy of Atlas connect', 'Connect directly']);
  });

  it('opens or ends the sign-in this phone keeps, while the sample covers it', async () => {
    await phone(signedIn);
    expect(choices(sheet)).toEqual(['Open my memories', 'Disconnect', 'Connect to another Memory']);
    expect(renderToStaticMarkup(sheet)).toContain('memory.example.com');
    // Whoever chose to change the connection has seen that already.
    expect(choices(<ConnectMemorySheet changing onClose={() => {}}/>)[0]).toBe('Connect with Companion');
  });

  it('carries on with the code that was waiting when it closed', async () => {
    await phone();
    await beginHistoryGrant(vi.fn(async () => Response.json({
      device_code: 'device-test', user_code: 'ABCD-1234', expires_in: 300, interval: 5,
      verification_uri_complete: 'https://hub.ci.computer/device?user_code=ABCD-1234',
    })));
    expect(renderToStaticMarkup(sheet)).toContain('ABCD-1234');
    expect(choices(sheet).slice(0, 3)).toEqual(['Open Companion approval', 'Cancel', 'Get a new code']);
  });

  it('speaks of no tab or browser in the phone apps', async () => {
    await phone();
    expect(renderToStaticMarkup(sheet)).not.toMatch(/\btab\b|browser/i);
    await phone(signedIn);
    expect(renderToStaticMarkup(<MemoryConnection url={MEMORY} onClose={() => {}}/>)).not.toMatch(/\btab\b|browser/i);
  });
});

describe('an open connection', () => {
  it('can be ended, and its account deleted, wherever it was made', async () => {
    expect(choices(<MemoryConnection url={MEMORY} historyScope onClose={() => {}}/>)).toEqual([
      'Refresh memories', 'Disconnect', 'Manage or delete an account', 'Your Companion account', 'Your account on this Memory',
    ]);
    openAt(`https://atlas.ci.computer/?memory=${encodeURIComponent(MEMORY)}`);
    const direct = choices(<ConnectMemorySheet connectedUrl={MEMORY} onClose={() => {}}/>);
    expect(direct).toContain('Disconnect from this server');
    expect(direct).toContain('Delete my account');
    await phone(signedIn);
    expect(choices(<MemoryConnection url={MEMORY} onClose={() => {}}/>)).toEqual([
      'Refresh memories', 'Disconnect', 'Delete my account',
    ]);
  });
});

describe('deleting what Atlas keeps', () => {
  it('has the name that the privacy policy gives it, and asks first', async () => {
    expect(choices(<ClearDeviceData/>)).toEqual(['Delete everything in this browser']);
    await phone();
    expect(choices(<ClearDeviceData/>)).toEqual(['Delete everything on this device']);
  });
});
