/** The page around the globe (src/renderers/XRStoryScene.tsx) for somebody who uses the keyboard, with stand-ins for the globe. */
import { createElement, useLayoutEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GlobeSceneProps, JourneyControls } from '../src/renderers/xr/GlobeScene.js';
import { all, mount, settle, words, type Node } from './mount.js';

const view = vi.hoisted(() => ({
  /** The button that has the keyboard focus. */
  focused: '',
  /** The one that had it when the sheet opened, and that the browser gives it back to. */
  before: '',
  enterVR: (): Promise<void> => Promise.resolve(),
  session: undefined as object | undefined,
  heard: undefined as ((state: { session?: object }) => void) | undefined,
}));

vi.mock('@react-three/xr', () => ({ useXRSessionModeSupported: () => false }));
vi.mock('../src/memory/available.js', () => ({ memoryConnectAvailable: () => true }));
vi.mock('../src/renderers/xr/xrStore.js', () => ({
  createAtlasXRStore: () => ({
    getState: () => ({ session: view.session }), enterVR: () => view.enterVR(),
    subscribe: (heard: typeof view.heard) => { view.heard = heard; return () => {}; },
  }),
}));
vi.mock('../src/renderers/xr/XRCanvas.js', () => ({ XRCanvas: ({ children }: { children: ReactNode }) => children }));
vi.mock('../src/renderers/xr/GlobeScene.js', () => ({
  GlobeScene: ({ controls, onControlsReady }: GlobeSceneProps) => {
    useLayoutEffect(() => {
      controls!.current = { travel: () => {} } as unknown as JourneyControls;
      onControlsReady!(true);
    }, [controls, onControlsReady]);
    return null;
  },
}));
vi.mock('../src/renderers/xr/useStoryGlobe.js', () => ({
  useStoryGlobe: () => ({ scene: { journey: null, source: 'satellite', focusedId: null }, stops: [], instant: null, playing: false, visit: {} }),
}));
vi.mock('../src/ui/ChapterPicker.js', () => ({
  ChapterPicker: ({ onSelect }: { onSelect: (memory: unknown) => void }) => createElement('select', { onChange: () => onSelect({}) }),
}));
vi.mock('../src/ui/ConnectMemorySheet.js', () => ({
  ConnectMemorySheet: () => { view.before = view.focused; return createElement('dialog'); },
}));
vi.mock('../src/ui/InstallAtlas.js', () => ({ InstallAtlas: () => null }));

let page: Node;
let unmount: () => void;
const button = (name: string) => all(page, 'button').find((node) => words(node) === name)!;
const panel = () => all(page, 'aside')[0];
/** Pressing a button leaves the focus on it, and it is nowhere once that button has gone. */
const press = (name: string) => { view.focused = name; button(name).props.onClick(); };

beforeEach(async () => {
  view.focused = view.before = '';
  vi.stubGlobal('window', { location: new URL('https://atlas.example.org/?renderer=xr') });
  vi.stubGlobal('navigator', { xr: { isSessionSupported: async () => true } });
  const { XRStoryScene } = await import('../src/renderers/XRStoryScene.js');
  ({ page, unmount } = mount(createElement(XRStoryScene, { story: { title: 'A trip', scenes: [] } as never })));
  await vi.waitFor(() => expect(button('Enter VR').props.disabled).toBe(false));
  button('Controls').focus = () => { view.focused = 'Controls'; };
});
afterEach(() => { unmount(); vi.unstubAllGlobals(); });

const open = async () => {
  press('Controls');
  await vi.waitFor(() => expect(panel()).toBeDefined());
  view.focused = 'inside the panel';
};
const closed = () => vi.waitFor(() => expect(panel()).toBeUndefined());

it.each<[string, () => void]>([
  ['Escape', () => panel()!.props.onKeyDown({ key: 'Escape' })],
  ['a chapter', () => all(page, 'select')[0]!.props.onChange()],
])('goes back to the Controls button when %s closes that panel', async (_name, close) => {
  await open();
  close();
  await closed();
  expect(view.focused).toBe('Controls');
});

it('has the focus there before the sheet opens, which gives it back when it closes', async () => {
  await open();
  press('Connect memories');
  await closed();
  expect(view.before).toBe('Controls');
});

it('keeps Enter VR in reach while the headset is asked, and asks it once', async () => {
  let refuse!: (reason: Error) => void;
  view.enterVR = vi.fn(() => new Promise<void>((_, reject) => { refuse = reject; }));
  // A screen reader has to know the place before there is something to read. Nobody else sees an empty box.
  const status = all(page, 'div').find((node) => node.props.role === 'status' && !words(node))!;
  expect(status.props.className).toBeUndefined();
  press('Enter VR');
  await vi.waitFor(() => expect(button('Opening…')).toBeDefined());
  expect(words(status)).toMatch(/^Waiting for the headset/);
  expect(button('Opening…').props).toMatchObject({ disabled: false, 'aria-disabled': true, 'aria-busy': true });
  press('Opening…');
  expect(view.enterVR).toHaveBeenCalledOnce();
  refuse(new Error('Declined'));
  await vi.waitFor(() => expect(button('Enter VR').props['aria-disabled']).toBe(false));
  const alert = () => all(page, 'div').find((node) => node.props.role === 'alert');
  expect([words(status), words(alert()!)]).toEqual(['', 'Could not start VR. Check headset permissions and try again.']);
  // With the button of the browser.
  view.heard!({});
  await settle();
  expect(alert()).toBeDefined();
  view.heard!({ session: {} });
  await vi.waitFor(() => expect(alert()).toBeUndefined());

  view.enterVR = vi.fn(async () => { throw new Error('Declined'); });
  press('Enter VR');
  await vi.waitFor(() => expect(alert()).toBeDefined());
  view.enterVR = vi.fn(async () => {});
  press('Enter VR');
  await vi.waitFor(() => expect([words(status), alert(), !!button('Enter VR')]).toEqual(['', undefined, true]));
  // It is open now.
  view.session = {};
  press('Enter VR');
  view.session = undefined;
  expect(view.enterVR).toHaveBeenCalledOnce();
});
