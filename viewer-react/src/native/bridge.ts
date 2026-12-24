/**
 * The bridge Capacitor injects into the page inside the iOS and Android apps.
 *
 * The web bundle never imports Capacitor (viewer-react/mobile/README.md explains why), so a
 * plugin is read from `window.Capacitor.Plugins`, the object the bridge fills with the app's
 * plugins, at the moment it is needed. In a browser, in the desktop app and in a test there is
 * no bridge, and these functions say so.
 */
interface NativeBridge {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  convertFileSrc?: (url: string) => string;
  Plugins?: Record<string, unknown>;
}

function bridge(): NativeBridge | undefined {
  return (globalThis as unknown as { Capacitor?: NativeBridge }).Capacitor;
}

/** True inside the iOS and Android apps, false in a browser or a test. */
export function isNativeShell(): boolean {
  return bridge()?.isNativePlatform?.() === true;
}

/** Which phone app this is, or null outside both. */
export function nativePlatform(): 'ios' | 'android' | null {
  const platform = isNativeShell() ? bridge()?.getPlatform?.() : undefined;
  return platform === 'ios' || platform === 'android' ? platform : null;
}

/**
 * True inside the desktop app (viewer-react/desktop), which Tauri marks with `window.isTauri`.
 * It has no Capacitor bridge, so `isNativeShell()` is false there.
 */
export function isDesktopShell(): boolean {
  return (globalThis as unknown as { isTauri?: boolean }).isTauri === true;
}

/** True in any installed app: the phone apps and the desktop app. Not the web app. */
export function isInstalledApp(): boolean {
  return isNativeShell() || isDesktopShell();
}

/** One of the app's plugins, or undefined where it is not installed. */
export function nativePlugin<T>(name: string): T | undefined {
  return bridge()?.Plugins?.[name] as T | undefined;
}

/** The address the page can fetch a `file:` or `content:` URL from. */
export function nativeFileSrc(url: string): string {
  return bridge()?.convertFileSrc?.(url) ?? url;
}
