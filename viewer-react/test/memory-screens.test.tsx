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
import { MEMORY_CONNECTION_REQUIRED } from '../src/memory/scope.js';
import { allDatesHref, memoryDayHref, NoLocatedMemories } from '../src/ui/MemorySelection.js';
import { all, mount, settle } from './mount.js';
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

describe('a requested slice of personal history', () => {
  const dated = 'https://atlas.ci.computer/?memoryStart=2019-06-18&memoryEnd=2019-06-18&memoryLimit=80';
  const selection = <StoryLoadError error={MEMORY_CONNECTION_REQUIRED}/>;

  it('starts with the exact day and limit on a cold tab and lets the person leave for the sample', () => {
    openAt(dated);
    const html = renderToStaticMarkup(selection);
    expect(html).toContain('June 18, 2019');
    expect(html).toContain('UTC · Up to 80 memories');
    expect(choices(selection)).toEqual([
      'Change day or time zone', 'Connect with Companion', 'Use a Memory address instead', 'Explore the sample trip',
    ]);
    expect(html).toContain('story=%2Fstories%2Fworld-postcards.json');
    expect(choices(<NoLocatedMemories change={() => {}}/>)).toContain('June 18, 2019 · Choose a day');
  });

  it('points to the Timeline visits when they are all a Memory has with a location', () => {
    const show = vi.fn();
    const hidden = <NoLocatedMemories change={() => {}} visits={{ count: 2500, shown: false, show }}/>;
    expect(renderToStaticMarkup(hidden)).toContain(`Your only memories with a location are ${(2500).toLocaleString()} Timeline visits.`);
    expect(choices(hidden)).toEqual(['Show Timeline visits']);
    const shown = renderToStaticMarkup(<NoLocatedMemories change={() => {}} visits={{ count: 1, shown: true, show }}/>);
    expect(shown).toContain('Your only memory with a location is a Timeline visit. They are the blue rings on the globe.');
    expect(shown).not.toContain('<button');
    // No visits, or a Memory that cannot tell: as before.
    expect(renderToStaticMarkup(<NoLocatedMemories change={() => {}} visits={{ count: 0, shown: false, show }}/>)).toContain('No memories with a location yet.');
    expect(renderToStaticMarkup(<NoLocatedMemories change={() => {}} visits={null}/>)).toContain('No memories with a location yet.');
    openAt(dated);
    const day = <NoLocatedMemories change={() => {}} visits={{ count: 3, shown: false, show }}/>;
    expect(renderToStaticMarkup(day)).toContain('Your only memories with a location for this selection are 3 Timeline visits.');
    expect(choices(day)).toEqual(['Show Timeline visits', 'June 18, 2019 · Choose a day']);
  });

  it('keeps the date visible when an approval expires and offers a way to renew, leave or try another date', () => {
    openAt(dated + '&memoryZone=America/Los_Angeles');
    const expired = <StoryLoadError error="Companion history approval expired. Connect again." historyScope/>;
    expect(renderToStaticMarkup(expired)).toContain('America/Los Angeles · Up to 80 memories');
    expect(choices(expired)).toEqual(expect.arrayContaining(['Change day or time zone', 'Renew approval', 'Disconnect', 'Explore the sample trip']));
  });

  it('preserves the chosen Memory, area, renderer and limit when changing days, never a prior bearer', () => {
    const url = new URL(memoryDayHref(
      dated + '&memory=' + MEMORY + '&memoryBbox=-123,32,-116,38&token=secret&code=secret&renderer=xr&t=10#private',
      '2024-05-08', 'America/Denver'));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      memoryStart: '2024-05-08', memoryEnd: '2024-05-08', memoryZone: 'America/Denver',
      memoryLimit: '80', memory: MEMORY, memoryBbox: '-123,32,-116,38', renderer: 'xr',
    });
    expect(url.hash).toBe('');
    expect(Object.fromEntries(new URL(allDatesHref(url.href)).searchParams)).toEqual({
      memoryLimit: '80', memory: MEMORY, memoryBbox: '-123,32,-116,38', renderer: 'xr',
    });
    expect(() => memoryDayHref(dated + '&memoryBbox=bad', '2024-05-08', 'UTC')).toThrow();
  });

  it('lets a person in a fresh tab switch from UTC to the zone of the visit before signing in', async () => {
    openAt(dated);
    const assign = vi.fn();
    Object.assign(window.location, { assign });
    const { page, unmount } = mount(selection);
    all(page, 'details')[0]!.props.onToggle({ currentTarget: { open: true } });
    await settle();
    expect(all(page, 'input')[0]!.props.value).toBe('2019-06-18');
    const zones = all(page, 'select')[0]!;
    expect(zones.props.value).toBe('UTC');
    zones.props.onChange({ target: { value: 'America/Los_Angeles' } });
    await settle();
    all(page, 'form')[0]!.props.onSubmit({ preventDefault() {} });
    expect(assign).toHaveBeenCalledWith(dated + '&memoryZone=America%2FLos_Angeles');
    unmount();
  });

  it('never sends a person to an unavailable Companion approval', () => {
    openAt(dated.replace('atlas.ci.computer', 'a-hub.example'));
    expect(choices(selection)).toContain('Connect directly');
    expect(choices(selection)).not.toContain('Connect with Companion');
    vi.stubGlobal('isTauri', true);
    expect(choices(selection)).toContain('Explore the sample trip');
    expect(choices(selection)).not.toContain('Connect directly');
  });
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
      'Choose a day', 'Refresh memories', 'Disconnect', 'Manage or delete an account', 'Your Companion account', 'Your account on this Memory',
    ]);
    openAt(`https://atlas.ci.computer/?memory=${encodeURIComponent(MEMORY)}`);
    const direct = choices(<ConnectMemorySheet connectedUrl={MEMORY} onClose={() => {}}/>);
    expect(direct).toContain('Disconnect from this server');
    expect(direct).toContain('Delete my account');
    await phone(signedIn);
    expect(choices(<MemoryConnection url={MEMORY} onClose={() => {}}/>)).toEqual([
      'Choose a day', 'Refresh memories', 'Disconnect', 'Delete my account',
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
