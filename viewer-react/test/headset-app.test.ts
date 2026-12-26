/** The page that opens in VR by itself (src/renderers/xr/HeadsetApp.tsx), with stand-ins for the canvas and the session. */
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ActionCardProps } from '../src/renderers/xr/ActionCard.js';
import { HeadsetApp } from '../src/renderers/xr/HeadsetApp.js';
import { MEMORY_CONNECTION_REQUIRED } from '../src/memory/scope.js';
import type { XRStory } from '../src/renderers/xr/useXRStory.js';
import { all, click, mount, settle, words } from './mount.js';

const view = vi.hoisted(() => ({
  supported: true,
  session: undefined as { end: () => Promise<void> } | undefined,
  story: { status: 'loading' } as XRStory,
  card: undefined as ActionCardProps | undefined,
  enterVR: (): Promise<void> => Promise.reject(new Error('Without a press')),
  heard: [] as string[],
}));

vi.mock('@react-three/fiber', () => ({ useFrame: () => {} }));
vi.mock('@react-three/xr', () => ({
  useXRSessionModeSupported: () => view.supported,
  useXR: (select: (state: unknown) => unknown) => select({ session: view.session }),
}));
vi.mock('../src/renderers/xr/xrStore.js', () => ({
  createAtlasXRStore: () => ({ getState: () => ({ session: view.session }), enterVR: () => view.enterVR() }),
}));
vi.mock('../src/story/sound.js', async (actual) => ({ ...await actual<object>(), cue: (name: string) => { view.heard.push(name); } }));
vi.mock('../src/renderers/xr/XRCanvas.js', () => ({ XRCanvas: ({ children }: { children: ReactNode }) => children }));
vi.mock('../src/renderers/xr/GlobeScene.js', () => ({ GlobeScene: () => null }));
vi.mock('../src/renderers/xr/useXRStory.js', () => ({ useXRStory: () => view.story }));
vi.mock('../src/renderers/xr/ActionCard.js', () => ({
  ActionCard: (props: ActionCardProps) => { view.card = props; return null; },
}));

const render = () => renderToStaticMarkup(createElement(HeadsetApp));
const close = vi.fn();
beforeEach(() => {
  Object.assign(view, {
    supported: true, session: undefined, story: { status: 'loading' }, card: undefined, heard: [],
    enterVR: () => Promise.reject(new Error('Without a press')),
  });
  close.mockClear();
  vi.stubGlobal('window', { location: { host: 'atlas.example.org' }, close });
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => vi.unstubAllGlobals());

const memoryUrl = 'https://memory.example.org';
const failed = (error: string, url?: string): XRStory => ({ status: 'failed', error, memoryUrl: url, historyScope: false });

describe('a card in VR, when there is no globe', () => {
  it.each<[string, XRStory, boolean]>([
    ['no connection', failed('Failed to fetch'), false],
    ['a story that is not there', failed('HTTP 404'), true],
    ['a Memory that asks for a sign-in', failed('Companion Memory returned HTTP 401.', memoryUrl), true],
    ['a Memory that does not answer', failed('Couldn’t reach Companion Memory', memoryUrl), true],
    ['a Memory without places', { status: 'empty', memory: true }, true],
    ['a map with notes only', { status: 'empty', memory: false }, true],
  ])('has a way out besides its other choices: %s', async (_name, story, onLine) => {
    const end = vi.fn(async () => {});
    Object.assign(view, { story, session: { end } });
    vi.stubGlobal('navigator', { onLine });
    render();
    const actions = view.card!.actions!;
    expect(actions.length).toBeGreaterThan(1);
    actions.at(-1)!.run();
    await vi.waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(end).toHaveBeenCalledOnce();
  });

  it('explains how to connect for a date-filtered link without a Memory address', () => {
    view.story = failed(MEMORY_CONNECTION_REQUIRED);
    render();
    expect(view.card?.heading).toBe('See your memories in the browser');
    expect(view.card?.lines?.join(' ')).toContain('connect there and choose Enter VR');
  });

  it('has none on the page, where there is nothing to leave', () => {
    view.story = { status: 'empty', memory: true };
    render();
    const labels = () => view.card!.actions!.map(({ label }) => label);
    const onPage = labels();
    view.session = { end: async () => {} };
    render();
    expect(labels().slice(0, -1)).toEqual(onPage);
  });
});

describe('the button', () => {
  it('says that the headset has not answered yet, and what came of it', async () => {
    vi.stubGlobal('navigator', { onLine: true, xr: new EventTarget() });
    const { page, unmount } = mount(createElement(HeadsetApp));
    await settle();
    const [button] = all(page, 'button');
    const said = () => all(page, 'p').map((line) => `${line.props.role}: ${words(line)}`);
    expect(button!.props.disabled).toBe(false);
    // A screen reader has to know the place before there is something to read.
    const [status] = all(page, 'p');
    expect(said()).toEqual(['status: ']);

    let answer!: { opens: () => void; refuses: () => void };
    view.enterVR = () => new Promise((opens, refuses) => { answer = { opens, refuses }; });
    const waits = ['status: Waiting for the headset. Put it on and check for a boundary or permission prompt.'];
    click(button!);
    await settle();
    expect(said()).toEqual(waits);
    expect(all(page, 'p')[0]).toBe(status);
    expect(button!.props).toMatchObject({ 'aria-busy': true, 'aria-disabled': true });
    expect(words(button!)).toBe('Opening…');
    click(button!);
    click(button!);
    answer.refuses();
    await settle();
    expect(said()).toEqual(['status: ', 'alert: VR did not start. Check the headset for a message, then try again.']);
    expect(button!.props).toMatchObject({ 'aria-busy': false, 'aria-disabled': false });
    click(button!);
    await settle();
    expect(said()).toEqual(waits);
    answer.opens();
    await settle();
    expect(said()).toEqual(['status: ']);
    expect(view.heard).toEqual(['open']);
    // It is open now.
    view.session = { end: async () => {} };
    view.enterVR = vi.fn(async () => {});
    click(button!);
    await settle();
    expect(view.enterVR).not.toHaveBeenCalled();
    unmount();
  });

  it('is not needed by somebody who comes from another page in VR', async () => {
    const xr = new EventTarget();
    vi.stubGlobal('navigator', { onLine: true, xr });
    view.enterVR = vi.fn(async () => { throw new Error('Without a press'); });
    const { unmount } = mount(createElement(HeadsetApp));
    await settle();
    const before = vi.mocked(view.enterVR).mock.calls.length;
    xr.dispatchEvent(new Event('sessiongranted'));
    await settle();
    expect(view.enterVR).toHaveBeenCalledTimes(before + 1);
    unmount();
  });

  it('says so as well when the page is still asking by itself, and then asks for the press', async () => {
    vi.stubGlobal('navigator', { onLine: true, xr: new EventTarget() });
    const asked: (() => void)[] = [];
    view.enterVR = () => new Promise((_, refuses) => { asked.push(() => refuses(new Error('No'))); });
    const { page, unmount } = mount(createElement(HeadsetApp));
    await settle();
    expect(words(all(page, 'p')[0]!)).toBe('');
    click(all(page, 'button')[0]!);
    await settle();
    expect(words(all(page, 'p')[0]!)).toMatch(/^Waiting/);
    asked[0]!();
    await settle();
    expect(asked).toHaveLength(2);
    expect(words(all(page, 'p')[0]!)).toMatch(/^Waiting/);
    asked[1]!();
    await settle();
    expect(words(all(page, 'p')[1]!)).toMatch(/^VR did not start/);
    unmount();
  });
});

describe('the page around it', () => {
  it.each([true, false])('links to who made the photos, the maps and the software (VR here: %s)', (supported) => {
    view.supported = supported;
    const links = [...render().matchAll(/<nav.*<\/nav>/g)][0]![0].matchAll(/href="([^"]+)"/g);
    const pages = [...links].map(([, href]) => href!);
    // The last one is written by the build (scripts/build-plugins.ts).
    expect(pages).toEqual(['/stories/credits.html', '/map-credits.html', '/licenses/THIRD-PARTY-NOTICES.txt']);
    for (const page of pages.slice(0, 2)) {
      expect(existsSync(fileURLToPath(new URL(`../public${page}`, import.meta.url)))).toBe(true);
    }
  });
});
