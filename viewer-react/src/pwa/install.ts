interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

/** Listen before story loading finishes. Each browser prompt is good for one click. */
export function watchInstall(win: Window & {
  Capacitor?: { isNativePlatform?: () => boolean };
  isTauri?: boolean;
}) {
  const display = win.matchMedia('(display-mode: standalone), (display-mode: window-controls-overlay)');
  const native = win.isTauri || win.Capacitor?.isNativePlatform?.();
  let installed = (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
  let pending: InstallPrompt | null = null;
  const listeners = new Set<() => void>();
  const visible = () => win.isSecureContext && win.self === win.top && !native && !installed && !display.matches;
  const notify = () => listeners.forEach(listener => listener());

  win.addEventListener('beforeinstallprompt', event => {
    if (!visible() || typeof (event as InstallPrompt).prompt !== 'function') return;
    event.preventDefault();
    pending = event as InstallPrompt;
  });
  win.addEventListener('appinstalled', () => {
    installed = true;
    pending = null;
    notify();
  });
  display.addEventListener?.('change', notify);

  return {
    visible,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async prompt(): Promise<boolean> {
      if (!pending || !visible()) return false;
      const event = pending;
      pending = null;
      try {
        await event.prompt();
        return true;
      } catch {
        return false;
      }
    },
  };
}

// main.tsx loads this module before it chooses a renderer. Both lazy menus
// must consume the same one-shot event, even if they mount after page load.
export const atlasInstall = typeof window === 'undefined' || !window.matchMedia ? null : watchInstall(window);

/** Give one relevant path when the browser doesn't supply an install prompt. */
export function installHelp({ userAgent, maxTouchPoints }: Pick<Navigator, 'userAgent' | 'maxTouchPoints'>): string {
  if (/OculusBrowser|Quest/i.test(userAgent)) {
    return 'Look for Install in the headset browser menu. If unavailable, bookmark Atlas and select Enter VR when you open it.';
  }
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
    return 'In Safari, tap Share → Add to Home Screen. Turn on Open as Web App if shown, then tap Add.';
  }
  if (/Android/i.test(userAgent)) {
    return 'In Chrome, open the ⋮ menu and choose Add to Home screen → Install.';
  }
  if (/Macintosh/.test(userAgent) && /Safari/.test(userAgent) && !/Chrome/.test(userAgent)) {
    return 'In Safari, choose File → Add to Dock, then click Add.';
  }
  return 'Open Atlas in Chrome or Edge and select the install icon in the address bar. If it’s missing, check your installed apps.';
}
