import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InteropPanel } from '../src/interop/InteropPanel.js';
import { onFileLaunched } from '../src/interop/launchedFiles.js';
import { reportStoryHref } from '../src/story/reportStory.js';
import { pauseWhenHidden } from '../src/ui/sceneAudio.js';
import { ScrapbookDrawer } from '../src/ui/ScrapbookDrawer.js';
import { Rail, TopBar } from '../src/ui/Shell.js';
import { commandKeys, rememberShortcuts, shortcutsEnabled } from '../src/ui/shortcuts.js';

afterEach(() => vi.unstubAllGlobals());

const none = () => {};

const rail = (more: Partial<ComponentProps<typeof Rail>> = {}) => renderToStaticMarkup(
  <Rail onFrameAll={none} peopleOpen={false} onCollections={none} collectionsOpen={false} scrapbookCount={0}
    onPresent={none} onInterop={none} interopOpen={false} canPresent importedCount={0} onDraw={none} drawing={false}
    onScenes={none} scenesOpen={false} sceneCount={0} onAbout={none} {...more} />,
);

const drawer = (more: Partial<ComponentProps<typeof ScrapbookDrawer>> = {}) => renderToStaticMarkup(
  <ScrapbookDrawer open entries={[{ id: 'a', title: 'Pier', timeMs: 0, whenDate: '', whenTime: '', tod: 'day', gradient: '' }]}
    title="" canSave={false} canClear saveState={{ s: 'idle' }} onClose={none} onTitle={none}
    onRemove={none} onClear={none} onCurate={none} onPlay={none} onSave={none} onDownload={none} {...more} />,
);

const panel = (more: Partial<ComponentProps<typeof InteropPanel>> = {}) => renderToStaticMarkup(
  <InteropPanel open onClose={none} story={null} files={[]} onImported={none} onRemoveFile={none} onClearImported={none}
    memory={null} onMemoryImported={none} {...more} />,
);

describe('controls that have nothing to do', () => {
  it('leaves out People when nobody is named, and Connect where a Memory cannot be connected', () => {
    expect(rail()).not.toContain('People');
    expect(rail()).not.toContain('Companion Memory');
    expect(rail({ onPeople: none, onMemory: none })).toMatch(/People.*Connect to Companion Memory/);
    expect(renderToStaticMarkup(<TopBar onSearch={none} sample />)).not.toContain('Connect');
  });

  it('leaves out who can see a saved journey, because Memory shows it to its owner only', () => {
    const saved = drawer({ canSave: true, saveState: { s: 'done', id: 'ev1' } });
    expect(saved).toContain('Saved to Companion Memory.');
    expect(saved).not.toMatch(/household|public|shar(e|ing)/i);
  });

  it('does not point to a connection this build cannot make', () => {
    expect(drawer()).toContain('Connect a write-enabled Companion Memory');
    expect(drawer({ canConnect: false })).not.toContain('Companion Memory');
    expect(panel({ onConnectMemory: none })).toContain('Import from Memory');
    expect(panel()).not.toContain('Import from Memory');
  });
});

describe("somebody else's story", () => {
  it('can be reported, with its address filled in', () => {
    const href = reportStoryHref('/api/stories/7?v=2', 'https://atlas.example/?story=x');
    const mail = new URL(href);
    expect(mail.protocol + mail.pathname).toBe('mailto:hello@ci.computer');
    expect(mail.searchParams.get('body')).toContain('https://atlas.example/api/stories/7?v=2');
    expect(rail({ reportHref: href })).toContain('Report this story');
    expect(rail()).not.toContain('Report');
  });
});

describe('the file picker', () => {
  it('lists every file on Android, which does not know the type of a map file', () => {
    expect(panel()).toContain('.kml');
    vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'android' });
    expect(panel()).not.toContain('accept=');
  });
});

describe('files the computer opens with the web app', () => {
  const launch = (page = '') => {
    let consumer: (launch: unknown) => void = none;
    const assign = vi.fn();
    vi.stubGlobal('launchQueue', { setConsumer: (next: typeof consumer) => { consumer = next; } });
    vi.stubGlobal('performance', { getEntriesByType: () => [{ type: 'reload', name: 'https://atlas.example/' + page }] });
    vi.stubGlobal('window', { location: { assign } });
    const take = vi.fn();
    const stop = onFileLaunched(take);
    return { open: (launch: unknown) => consumer(launch), take, stop, assign };
  };
  const track = new File(['<gpx/>'], 'walk.gpx');
  const files = [{ getFile: async () => track }, { getFile: async () => { throw new Error('moved'); } }];

  it('takes each file it can read', async () => {
    const { open, take, stop, assign } = launch();
    open({ files });
    await vi.waitFor(() => expect(take).toHaveBeenCalledTimes(1));
    expect(take.mock.calls[0]![0]).toBe(track);
    expect(assign).not.toHaveBeenCalled();
    stop();
    open({ files });
    await Promise.resolve();
    expect(take).toHaveBeenCalledTimes(1);
  });

  it.each(['?story=trip', 'headset/', 'map-credits.html'])('follows a link to %s', (page) => {
    const { open, assign } = launch();
    open({ targetURL: 'https://atlas.example/' + page });
    expect(assign).toHaveBeenCalledExactlyOnceWith('https://atlas.example/' + page);
  });

  it('does not reload the map for a plain start, or for the link that it shows', () => {
    const { open, assign } = launch('?story=trip');
    open({ targetURL: 'https://atlas.example/' });
    open({ targetURL: 'https://atlas.example/?story=trip' });
    expect(assign).not.toHaveBeenCalled();
  });

  it('does nothing in a browser without it', () => {
    expect(onFileLaunched(none)).toBeTypeOf('function');
  });
});

describe('the slideshow recording', () => {
  it('pauses when the app is out of sight, and only if it was playing', () => {
    const page = Object.assign(new EventTarget(), { hidden: true });
    const audio = { state: () => ({ url: 'a.mp3', status }), pause: vi.fn() };
    let status: 'playing' | 'paused' = 'paused';
    const stop = pauseWhenHidden(audio, page as unknown as Document);
    page.dispatchEvent(new Event('visibilitychange'));
    expect(audio.pause).not.toHaveBeenCalled();
    status = 'playing';
    page.dispatchEvent(new Event('visibilitychange'));
    expect(audio.pause).toHaveBeenCalledTimes(1);
    stop();
    page.dispatchEvent(new Event('visibilitychange'));
    expect(audio.pause).toHaveBeenCalledTimes(1);
  });
});

describe('keyboard shortcuts', () => {
  it('stay off once they are switched off', () => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    });
    expect(shortcutsEnabled()).toBe(true);
    rememberShortcuts(false);
    expect(shortcutsEnabled()).toBe(false);
    rememberShortcuts(true);
    expect(shortcutsEnabled()).toBe(true);
  });

  it('are named as this computer names them', () => {
    expect(commandKeys('K', 'MacIntel')).toBe('⌘K');
    expect(commandKeys('K', 'Win32')).toBe('Ctrl+K');
  });
});
