/**
 * What the iOS and Android apps add to the viewer: the system's save and share sheets, map
 * files opened from other apps, and the Android back gesture.
 *
 * A web view leaves all four out. A download link does nothing in it, Android's has no share
 * sheet, and neither one hears about an opened file or a back gesture. The other half is the
 * AtlasShell plugin: viewer-react/mobile/ios/App/App/AtlasShellPlugin.swift and
 * viewer-react/mobile/android/app/src/main/java/com/companionintelligence/atlas/AtlasShellPlugin.java.
 * It also keeps the copies that ./keptData.ts makes.
 */
import { nativeFileSrc, nativePlatform, nativePlugin } from './bridge.js';

interface Listener { remove(): Promise<void> | void }

interface AtlasShell {
  /** Offers the file to the person. The app reports its own failures on screen. */
  save(options: { name: string; type: string; data: string }): Promise<void>;
  share(options: ShareableLink): Promise<void>;
  /** Puts the app in the background (Android). */
  leave(): Promise<void>;
  /** Whether back comes to the page first, or is Android's own (Android). */
  setBack(options: { enabled: boolean }): Promise<void>;
  addListener(event: 'fileOpened', listener: (file: { name: string; url: string }) => void): Promise<Listener> | Listener;
  addListener(event: 'back', listener: () => void): Promise<Listener> | Listener;
}

export interface ShareableLink { title?: string; url: string }

const shell = () => nativePlugin<AtlasShell>('AtlasShell');

/** Offer `blob` through the phone's save sheet. False where there is no phone app to do it. */
export function saveFromShell(blob: Blob, name: string): boolean {
  const app = shell();
  if (!app) return false;
  void base64(blob).then((data) => app.save({ name, type: blob.type, data })).catch(() => {});
  return true;
}

/**
 * The system share sheet, or null where there is none. Most browsers bring their own; the
 * Android web view does not, so inside the apps the sheet comes from the shell.
 */
export function systemShare(): ((link: ShareableLink) => Promise<void>) | null {
  const app = shell();
  if (app) return (link) => app.share(link);
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    return (link) => navigator.share(link);
  }
  return null;
}

/** Receive the map files other apps open in Atlas. Returns the function that stops it. */
export function onFileOpened(take: (file: File) => void): () => void {
  return listen((app) => app.addListener('fileOpened', ({ name, url }) => {
    void fetch(nativeFileSrc(url))
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.blob();
      })
      .then((blob) => take(new File([blob], name)))
      .catch(() => alert(`Atlas couldn’t open ${name}. Go back to the app it came from and open it again.`));
  }));
}

/**
 * Let the Android back gesture close what is on top before it leaves the app. `close` says
 * whether it closed anything. iOS has no such gesture, and never sends the event.
 */
export function onBack(close: () => boolean): () => void {
  return listen((app) => app.addListener('back', () => { if (!close()) void app.leave(); }));
}

/**
 * Keep Android told whether back would close something, which `closes` says. When it would not, the
 * gesture is Android's own and shows the home screen behind the app on its way out. Some layers
 * open without the rest of the viewer knowing, so this asks again whenever the page changes.
 */
export function watchBack(closes: () => boolean): () => void {
  const app = nativePlatform() === 'android' ? shell() : undefined;
  if (!app) return () => {};
  let told: boolean | undefined;
  const tell = () => {
    const enabled = closes();
    if (enabled === told) return;
    told = enabled;
    void app.setBack({ enabled });
  };
  const observer = new MutationObserver(tell);
  observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'class'] });
  tell();
  return () => observer.disconnect();
}

/**
 * Close a layer that keeps its own open state, by sending it what its Escape key would. Of several,
 * the last on the page is the one on top. Returns whether `selector` found one.
 */
export function escapePageLayer(selector: string): boolean {
  const layer = [...document.querySelectorAll(selector)].at(-1);
  // A modal dialog hears Escape as a cancel event, which only the browser turns the key into.
  layer?.dispatchEvent(layer instanceof HTMLDialogElement
    ? new Event('cancel', { cancelable: true })
    : new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  return layer !== undefined;
}

function listen(add: (app: AtlasShell) => Promise<Listener> | Listener): () => void {
  const app = shell();
  if (!app) return () => {};
  const listener = Promise.resolve(add(app));
  return () => { void listener.then((l) => l.remove()); };
}

/** The bridge carries text only. */
async function base64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  // In pieces: one call can't take a large file's bytes as its arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
