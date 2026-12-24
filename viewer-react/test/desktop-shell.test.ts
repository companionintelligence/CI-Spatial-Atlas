import { afterEach, describe, expect, it, vi } from 'vitest';
import { onDesktopFileOpened } from '../src/native/desktopShell.js';

afterEach(() => vi.unstubAllGlobals());

/** The desktop app, holding `waiting` for the page. Files are sent as it sends them. */
function desktop(waiting: [name: string, contents: string][]) {
  const page = new EventTarget();
  const invoke = vi.fn(async () => {
    const next = waiting.shift();
    return new TextEncoder().encode(next ? next.join('\n') : '').buffer;
  });
  vi.stubGlobal('isTauri', true);
  vi.stubGlobal('window', Object.assign(page, { __TAURI_INTERNALS__: { invoke } }));
  return {
    invoke,
    open(name: string, contents: string) {
      waiting.push([name, contents]);
      page.dispatchEvent(new Event('atlas-file-opened'));
    },
  };
}

describe('files opened with the desktop app', () => {
  it('takes the ones that started the app, and later ones as they come', async () => {
    const app = desktop([['Tåg.kml', '<kml>\n</kml>'], ['empty.gpx', '']]);
    const taken: File[] = [];
    const stop = onDesktopFileOpened((file) => taken.push(file));
    await vi.waitFor(() => expect(taken).toHaveLength(2));
    expect(taken.map((file) => file.name)).toEqual(['Tåg.kml', 'empty.gpx']);
    expect(await Promise.all(taken.map((file) => file.text()))).toEqual(['<kml>\n</kml>', '']);

    app.open('later.geojson', '{}');
    await vi.waitFor(() => expect(taken).toHaveLength(3));

    stop();
    const asked = app.invoke.mock.calls.length;
    app.open('unwanted.kml', '<kml/>');
    expect(app.invoke).toHaveBeenCalledTimes(asked);
  });

  it('asks once and gives up when the app refuses', async () => {
    const { invoke } = desktop([]);
    invoke.mockRejectedValue(new Error('not allowed'));
    onDesktopFileOpened(() => {});
    await new Promise((done) => setTimeout(done));
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('does nothing in a browser', () => {
    expect(() => onDesktopFileOpened(() => {})()).not.toThrow();
  });
});
