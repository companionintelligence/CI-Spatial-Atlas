/** The way out when the added files are too much for a device: a start without them, and the list of them after it. */
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, mount, words, type Node } from './mount.js';

// mount.ts has no top layer to show a dialog in, and nothing to draw a globe with.
vi.mock('../src/ui/MemoryDialog.js', () => ({
  MemoryDialog: ({ title, children }: { title: string; children: ReactNode }) => createElement('section', { title }, children),
}));
vi.mock('cesium', () => ({ GoogleMaps: {}, Ion: {} }));
vi.mock('../src/AtlasApp.js', () => ({ AtlasApp: () => 'The map.' }));

const RIDE = { fileName: 'ride.gpx', text: '<gpx/>' };
const HUGE = { fileName: 'huge.gpx', text: '<gpx></gpx>' };
const WALK = { fileName: 'walk.kml', text: '<kml/>' };
const TODAY = { fileName: 'today.geojson', text: '{}' };

function storage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
}

const reload = vi.fn();
beforeEach(() => {
  reload.mockClear();
  vi.stubGlobal('window', { location: { reload, search: '' } });
  vi.stubGlobal('localStorage', storage());
  vi.stubGlobal('sessionStorage', storage());
  vi.stubGlobal('indexedDB', new IDBFactory());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A new page, with nothing in memory from the last one, which ended without a word. */
async function openPage() {
  vi.resetModules();
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('document', page);
  const [myMap, mark, { AppStopped }, { MapApp }] = await Promise.all([
    import('../src/story/myMap.js'), import('../src/story/openingFiles.js'),
    import('../src/ui/AppStopped.js'), import('../src/mapApp.js'),
  ]);
  return {
    ...myMap, ...mark,
    turns: (state: 'visible' | 'hidden') => { page.visibilityState = state; page.dispatchEvent(new Event('visibilitychange')); },
    stopped: () => mount(createElement(AppStopped)).page,
    map: () => mount(createElement(MapApp)).page,
  };
}
const buttons = (page: Node) => all(page, 'button').map((button) => button.props['aria-label'] ?? words(button));
const press = (page: Node, name: string) =>
  all(page, 'button')[buttons(page).indexOf(name)]!.props.onClick();
/** Longer than the usual second, for a busy machine. */
const until = (check: () => unknown) => vi.waitFor(check, 20_000);

describe('opening Atlas without the added files', () => {
  it('leaves out the files there are, and deletes nothing', async () => {
    const page = await openPage();
    for (const file of [RIDE, HUGE, WALK]) await page.keepFile(file);
    press(page.stopped(), 'Open without my files');
    await until(() => expect(reload).toHaveBeenCalledOnce());

    const next = await openPage();
    expect(next.endedOpeningFiles()).toBe(false);
    expect(await next.keptFiles()).toEqual([]);
    expect(await next.keepFile(TODAY)).toBe(true);
    expect(await (await openPage()).keptFiles()).toEqual([TODAY]);

    // Every start lists them until somebody decides.
    const list = (await openPage()).map();
    await until(() => expect(buttons(list)).toEqual(
      ['Remove ride.gpx', 'Remove huge.gpx', 'Remove walk.kml', 'Put back on the map', 'Not now'],
    ));
    press(list, 'Remove huge.gpx');
    await until(() => expect(words(list)).not.toContain('huge.gpx'));
    press(list, 'Put back on the map');
    expect(reload).toHaveBeenCalledTimes(2);

    const last = await openPage();
    expect(await last.keptFiles()).toEqual([RIDE, WALK, TODAY]);
    expect(await last.leftOutFiles()).toEqual([]);
  }, 60_000);

  it('lists none when none was left out, when somebody puts it off, or in an embedded map', async () => {
    const page = await openPage();
    await page.keepFile(RIDE);
    const before = page.map();
    await page.leaveFilesOut();
    const list = page.map();
    await until(() => expect(words(list)).toContain('ride.gpx'));
    expect(words(before)).toBe('The map.');
    press(list, 'Not now');
    await until(() => expect(words(list)).toBe('The map.'));
    expect(await page.leftOutFiles()).toHaveLength(1);

    vi.stubGlobal('window', { location: { search: '?embed=1' } });
    const embedded = page.map();
    vi.stubGlobal('window', { location: { search: '' } });
    const whole = page.map();
    await until(() => expect(words(whole)).toContain('ride.gpx'));
    expect(words(embedded)).toBe('The map.');
  });

  it('takes a file back on the map when somebody opens it again', async () => {
    const page = await openPage();
    await page.keepFile(RIDE);
    await page.leaveFilesOut();
    await page.keepFile(RIDE);
    await page.keepFile(RIDE);
    expect(await (await openPage()).keptFiles()).toEqual([RIDE]);
  });

  it('is offered only where files may be the reason', async () => {
    const page = await openPage();
    expect(await page.keptFiles()).toEqual([]);
    expect(buttons(page.stopped())).toEqual(['Reload Atlas']);
    await page.keepFile(RIDE);
    expect(buttons(page.stopped())).toEqual(['Reload Atlas', 'Open without my files']);
  });
});

describe('a page that ends while it opens the files', () => {
  const phone = () => vi.stubGlobal('Capacitor', { isNativePlatform: () => true });

  it.each([['a browser', () => {}], ['a phone app', phone]])('has the next one ask first, in %s', async (_where, enter) => {
    enter();
    await (await openPage()).keepFile(RIDE);
    const next = await openPage();
    expect(next.endedOpeningFiles()).toBe(true);
    const stopped = next.stopped();
    expect(buttons(stopped)).toEqual(['Reload Atlas', 'Open without my files']);

    // Reloading tries again, and marks the files again.
    press(stopped, 'Reload Atlas');
    expect(reload).toHaveBeenCalledOnce();
    const again = await openPage();
    expect(again.endedOpeningFiles()).toBe(false);
    expect(await again.keptFiles()).toEqual([RIDE]);
    expect((await openPage()).endedOpeningFiles()).toBe(true);
  });

  it('still counts after the phone app was closed, but not in another tab of a browser', async () => {
    await (await openPage()).keepFile(RIDE);
    vi.stubGlobal('sessionStorage', storage());
    expect((await openPage()).endedOpeningFiles()).toBe(false);

    phone();
    await (await openPage()).keptFiles();
    vi.stubGlobal('sessionStorage', storage());
    expect((await openPage()).endedOpeningFiles()).toBe(true);
  });

  it('is not one that lasted ten seconds with the files, or one that somebody left', async () => {
    const page = await openPage();
    await page.keepFile(RIDE);
    page.turns('visible');
    expect(page.endedOpeningFiles()).toBe(true);
    page.turns('hidden');
    expect(page.endedOpeningFiles()).toBe(false);

    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await page.keptFiles();
    vi.advanceTimersByTime(9_000);
    expect(page.endedOpeningFiles()).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(page.endedOpeningFiles()).toBe(false);
  });
});
