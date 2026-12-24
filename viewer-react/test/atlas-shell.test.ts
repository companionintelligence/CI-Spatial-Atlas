/**
 * The viewer's half of the AtlasShell plugin: what the page asks the iOS and Android apps for, and
 * what it does where neither is there. The native halves can't run here, so mobile/tests checks
 * that both offer every method and event used below.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativePlatform } from '../src/native/bridge.js';
import { escapePageLayer, onBack, onFileOpened, saveFromShell, systemShare, watchBack } from '../src/native/atlasShell.js';
import { downloadBlob } from '../src/interop/exportFile.js';

type Handler = (event: never) => void;

function installShell(platform: 'ios' | 'android' = 'android') {
  const handlers = new Map<string, Handler>();
  const app = {
    save: vi.fn(async () => {}),
    share: vi.fn(async () => {}),
    leave: vi.fn(async () => {}),
    setBack: vi.fn(async () => {}),
    addListener: vi.fn((event: string, handler: Handler) => {
      handlers.set(event, handler);
      return { remove: () => { handlers.delete(event); } };
    }),
  };
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    getPlatform: () => platform,
    convertFileSrc: (url: string) => url.replace('content:/', 'https://localhost/_capacitor_content_'),
    Plugins: { AtlasShell: app },
  });
  return { app, send: (event: string, data: unknown = {}) => handlers.get(event)?.(data as never), handlers };
}

afterEach(() => vi.unstubAllGlobals());

describe('saving a file', () => {
  it('goes to the phone’s save sheet, with its name, type and bytes', async () => {
    const { app } = installShell();
    downloadBlob(new Blob(['<kml>Tromsø</kml>'], { type: 'application/vnd.google-earth.kml+xml' }), 'trip.kml');
    await vi.waitFor(() => expect(app.save).toHaveBeenCalledOnce());
    const [{ data, ...file }] = app.save.mock.calls[0] as unknown as [{ data: string }];
    expect(file).toEqual({ name: 'trip.kml', type: 'application/vnd.google-earth.kml+xml' });
    expect(Buffer.from(data, 'base64').toString('utf8')).toBe('<kml>Tromsø</kml>');
  });

  it('carries a large file unchanged', async () => {
    const { app } = installShell('ios');
    const bytes = Uint8Array.from({ length: 200_000 }, (_, i) => i % 251);
    expect(saveFromShell(new Blob([bytes]), 'large.bin')).toBe(true);
    await vi.waitFor(() => expect(app.save).toHaveBeenCalledOnce());
    const [{ data }] = app.save.mock.calls[0] as unknown as [{ data: string }];
    expect(Buffer.from(data, 'base64').equals(Buffer.from(bytes))).toBe(true);
  });

  it('leaves the download to the browser where there is no app', () => {
    expect(saveFromShell(new Blob(['x']), 'x.kml')).toBe(false);
  });
});

describe('sharing a link', () => {
  const link = { title: 'Companion Atlas', url: 'https://atlas.ci.computer/?view=1' };

  it('uses the app’s sheet inside the app, even where the web view has its own', async () => {
    const { app } = installShell();
    const web = vi.fn(async () => {});
    vi.stubGlobal('navigator', { share: web });
    await systemShare()?.(link);
    expect(app.share).toHaveBeenCalledWith(link);
    expect(web).not.toHaveBeenCalled();
  });

  it('uses the browser’s sheet where it has one, and offers nothing where it has not', async () => {
    const web = vi.fn(async () => {});
    vi.stubGlobal('navigator', { share: web });
    await systemShare()?.(link);
    expect(web).toHaveBeenCalledWith(link);
    vi.stubGlobal('navigator', {});
    expect(systemShare()).toBeNull();
  });
});

describe('a file opened from another app', () => {
  it('reaches the importer under its own name', async () => {
    const { send } = installShell();
    const fetched = vi.fn(async () => new Response('<gpx/>'));
    vi.stubGlobal('fetch', fetched);
    const taken: File[] = [];
    onFileOpened((file) => taken.push(file));
    send('fileOpened', { name: 'ride.gpx', url: 'content://downloads/31' });
    await vi.waitFor(() => expect(taken).toHaveLength(1));
    expect(fetched).toHaveBeenCalledWith('https://localhost/_capacitor_content_/downloads/31');
    expect(taken[0]!.name).toBe('ride.gpx');
    expect(await taken[0]!.text()).toBe('<gpx/>');
  });

  it('is named to the person, and not imported empty, when it can no longer be read', async () => {
    const { send } = installShell();
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const take = vi.fn();
    onFileOpened(take);
    send('fileOpened', { name: 'ride.gpx', url: 'content://downloads/31' });
    await vi.waitFor(() => expect(alert).toHaveBeenCalledWith(expect.stringContaining('ride.gpx')));
    expect(take).not.toHaveBeenCalled();
  });
});

describe('the Android back gesture', () => {
  it('closes what is on top, and leaves the app only when nothing was', () => {
    const { app, send } = installShell();
    let open = 1;
    onBack(() => open-- > 0);
    send('back');
    expect(app.leave).not.toHaveBeenCalled();
    send('back');
    expect(app.leave).toHaveBeenCalledOnce();
  });

  it('stops listening when the viewer goes away', async () => {
    const { handlers } = installShell();
    const stop = onBack(() => true);
    expect(handlers.has('back')).toBe(true);
    stop();
    await vi.waitFor(() => expect(handlers.has('back')).toBe(false));
  });

  /** A page whose changes the test makes by hand. */
  function installPage() {
    let changed = () => {};
    vi.stubGlobal('document', { body: {} });
    vi.stubGlobal('MutationObserver', class {
      constructor(callback: () => void) { changed = callback; }
      observe() {}
      disconnect() { changed = () => {}; }
    });
    return { change: () => changed() };
  }

  it('comes to the page only while something there would close', () => {
    const { app } = installShell();
    const { change } = installPage();
    let open = false;
    const stop = watchBack(() => open);
    expect(app.setBack.mock.calls).toEqual([[{ enabled: false }]]);

    open = true;
    change();
    change();
    open = false;
    change();
    expect(app.setBack.mock.calls.slice(1)).toEqual([[{ enabled: true }], [{ enabled: false }]]);

    open = true;
    stop();
    change();
    expect(app.setBack).toHaveBeenCalledTimes(3);
  });

  it('is not asked about on an iPhone, which has none', () => {
    const { app } = installShell('ios');
    watchBack(() => true)();
    expect(app.setBack).not.toHaveBeenCalled();
  });

  it('closes the dialog on top of another one', () => {
    class Dialog extends EventTarget { closed = false; }
    vi.stubGlobal('HTMLDialogElement', Dialog);
    const dialogs = [new Dialog(), new Dialog()];
    for (const dialog of dialogs) dialog.addEventListener('cancel', () => { dialog.closed = true; });
    vi.stubGlobal('document', { querySelectorAll: () => dialogs });
    expect(escapePageLayer('dialog[open]')).toBe(true);
    expect(dialogs.map((dialog) => dialog.closed)).toEqual([false, true]);
    vi.stubGlobal('document', { querySelectorAll: () => [] });
    expect(escapePageLayer('dialog[open]')).toBe(false);
  });
});

describe('outside the phone apps', () => {
  it('there is no platform, and listening is harmless', () => {
    expect(nativePlatform()).toBeNull();
    expect(() => { onBack(() => true)(); watchBack(() => true)(); onFileOpened(() => {})(); }).not.toThrow();
  });
});
