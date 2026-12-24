import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { memoryConnectAvailable } from '../src/memory/available.js';
import { isDesktopShell, isInstalledApp } from '../src/native/bridge.js';
import { closeInAppBrowser, openInAppBrowser } from '../src/native/inAppBrowser.js';
import { thisDevice } from '../src/native/wording.js';
import { AppErrorBoundary, AppStopped } from '../src/ui/AppStopped.js';
import { all, mount, words } from './mount.js';

afterEach(() => vi.unstubAllGlobals());

const phone = (Plugins: Record<string, unknown> = {}) =>
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios', Plugins });

describe('which app this is', () => {
  it('tells a browser, a phone app and the desktop app apart', () => {
    expect([isDesktopShell(), isInstalledApp(), thisDevice()]).toEqual([false, false, 'this browser']);
    phone();
    expect([isDesktopShell(), isInstalledApp(), thisDevice()]).toEqual([false, true, 'this device']);
    vi.unstubAllGlobals();
    vi.stubGlobal('isTauri', true);
    expect([isDesktopShell(), isInstalledApp(), thisDevice()]).toEqual([true, true, 'this device']);
  });

  it('offers a Memory connection except in the desktop app and in a build without it', () => {
    expect(memoryConnectAvailable({})).toBe(true);
    expect(memoryConnectAvailable({ VITE_ATLAS_CONNECT: 'off' })).toBe(false);
    vi.stubGlobal('isTauri', true);
    expect(memoryConnectAvailable({})).toBe(false);
  });
});

describe('the in-app browser', () => {
  it('opens and closes over the phone app, and leaves the link to everyone else', async () => {
    expect(await openInAppBrowser('https://ci.computer')).toBe(false);
    const open = vi.fn(async () => {});
    const close = vi.fn(async () => { throw new Error('not open'); });
    phone({ Browser: { open, close } });
    expect(await openInAppBrowser('https://ci.computer')).toBe(true);
    expect(open).toHaveBeenCalledWith({ url: 'https://ci.computer' });
    await expect(closeInAppBrowser()).resolves.toBeUndefined();
  });
});

describe('when Atlas stops', () => {
  it('offers a way back instead of a blank page', () => {
    const html = renderToStaticMarkup(<AppStopped what="The map"/>);
    expect(html).toContain('The map stopped.');
    expect(html).toContain('Reload Atlas');
    expect(html).not.toContain('Carry on without the map');
    expect(AppErrorBoundary.getDerivedStateFromError()).toEqual({ failed: true });
  });

  it('lets people go on without a map that cannot run, and take away what stops it', () => {
    const goOn = vi.fn();
    const { page, unmount } = mount(<AppStopped what="The map" withLayers goOn={goOn}/>);
    expect(words(page)).toContain('If it stops again, carry on without the map and turn off its layers.');
    const buttons = all(page, 'button');
    expect(buttons.map((button) => words(button))).toEqual(['Reload Atlas', 'Carry on without the map']);
    (buttons[1]!.props as { onClick: () => void }).onClick();
    expect(goOn).toHaveBeenCalledOnce();
    unmount();
  });

  it('says what is missing where the map cannot start', () => {
    const html = renderToStaticMarkup(<AppStopped what="The map" noGraphics withLayers goOn={() => {}}/>);
    expect(html).toContain('The map can’t start here.');
    expect(html).toContain('turn on graphics acceleration');
    expect(html).not.toContain('layers');
    expect(html).toContain('Carry on without the map');
  });
});
