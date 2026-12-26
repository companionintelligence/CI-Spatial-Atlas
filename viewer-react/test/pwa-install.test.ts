import { describe, expect, it, vi } from 'vitest';
import { installHelp, watchInstall } from '../src/pwa/install.js';

function windowStub(overrides: Record<string, unknown> = {}) {
  const target = new EventTarget();
  const display = Object.assign(new EventTarget(), { matches: false });
  const win = Object.assign(target, {
    isSecureContext: true, self: target, top: target, navigator: {}, matchMedia: () => display,
    ...overrides,
  }) as unknown as Window;
  return { win, display };
}

function browser(overrides: Record<string, unknown> = {}) {
  const { win, display } = windowStub(overrides);
  return { win, display, install: watchInstall(win) };
}

describe('Install Atlas', () => {
  it('keeps a cold-start browser prompt for the renderer loaded later', async () => {
    const { win } = windowStub();
    const prompt = vi.fn().mockResolvedValue({ outcome: 'accepted' });
    vi.resetModules();
    vi.stubGlobal('window', win);
    try {
      // Import on startup, let the browser fire, then get the menu's reference.
      await import('../src/pwa/install.js');
      const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
      win.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      const { atlasInstall } = await import('../src/pwa/install.js');
      expect(await atlasInstall?.prompt()).toBe(true);
      expect(await atlasInstall?.prompt()).toBe(false);
      expect(prompt).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it('captures a prompt before the menu opens, consumes it once and hides on installation', async () => {
    const { win, install } = browser();
    const prompt = vi.fn().mockResolvedValue({ outcome: 'dismissed' });
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });
    win.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    expect(await install.prompt()).toBe(true);
    expect(await install.prompt()).toBe(false);
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(install.visible()).toBe(true);
    const notify = vi.fn();
    const unsubscribe = install.subscribe(notify);
    win.dispatchEvent(new Event('appinstalled'));
    expect(install.visible()).toBe(false);
    expect(notify).toHaveBeenCalledOnce();
    unsubscribe();
  });

  it('falls back to instructions when a native prompt fails', async () => {
    const { win, install } = browser();
    win.dispatchEvent(Object.assign(new Event('beforeinstallprompt'), { prompt: vi.fn().mockRejectedValue(new Error('unavailable')) }));
    expect(await install.prompt()).toBe(false);
  });

  it('hides in native shells, frames, insecure origins and standalone windows', () => {
    for (const options of [{ isTauri: true }, { Capacitor: { isNativePlatform: () => true } },
      { top: {} }, { isSecureContext: false }, { navigator: { standalone: true } }]) {
      expect(browser(options).install.visible()).toBe(false);
    }
    const { display, install } = browser();
    display.matches = true;
    expect(install.visible()).toBe(false);
  });

  it.each([
    ['iPhone', 5, 'Share'], ['Macintosh Safari', 5, 'Home Screen'], ['Macintosh Safari', 0, 'Dock'],
    ['Android Chrome', 5, 'Home screen'], ['Android OculusBrowser', 0, 'Enter VR'],
    ['Macintosh Chrome Safari', 0, 'address bar'],
  ] as const)('gives a manual path for %s with %s touch points', (userAgent, maxTouchPoints, expected) => {
    expect(installHelp({ userAgent, maxTouchPoints })).toContain(expected);
  });
});
