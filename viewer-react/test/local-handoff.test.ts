import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Story } from '@companion-atlas/story';
import {
  clearLocalHandoff, dropExpiredHandoffs, localHandoffScope, readLocalHandoff, writeLocalHandoff,
} from '../src/story/localHandoff.js';
import { importText } from '../src/interop/importFile.js';
import { TopBar } from '../src/ui/Shell.js';

const base: Story = {
  schema: 'companion.atlas/story@1',
  id: 'base',
  title: 'Base',
  scenes: [],
};

describe('local WebXR handoff', () => {
  it('scopes local data to the loaded story and source', () => {
    expect(localHandoffScope(base, 'story')).toBe('story:base');
    expect(localHandoffScope(base, 'memory')).toBe('memory:base');
  });

  it('reports an oversized story before touching browser storage', async () => {
    const oversized: Story = { ...base, description: 'x'.repeat(65 * 1024 * 1024) };
    await expect(writeLocalHandoff(base, 'story', oversized)).rejects.toThrow(/64 MB VR handoff limit/);
  });

  it('shows the handoff failure while staying in the flat view', () => {
    const html = renderToStaticMarkup(createElement(TopBar, {
      onSearch: () => {},
      onViewInVR: () => {},
      handoffError: 'This local story exceeds the 64 MB VR handoff limit.',
    }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('64 MB VR handoff limit');
    expect(html).toContain('aria-label="View in VR"');
  });
});

describe('the copy made for the headset view', () => {
  let tab: Map<string, string>;
  const openTab = (values = new Map<string, string>()) => {
    tab = values;
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => tab.get(key) ?? null,
      setItem: (key: string, value: string) => { tab.set(key, value); },
      removeItem: (key: string) => { tab.delete(key); },
    });
  };
  /** The copy is still in the browser's files when a tab that holds its marker can read it. */
  const readable = (marker: Map<string, string>) => {
    openTab(new Map(marker));
    return readLocalHandoff(base, 'story').then((story) => story !== null, () => false);
  };

  beforeEach(() => openTab());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('says whether it was a saved journey, whose words are its own', async () => {
    await writeLocalHandoff(base, 'story', base, null, { saved: true });
    expect((await readLocalHandoff(base, 'story'))?.saved).toBe(true);
    await writeLocalHandoff(base, 'story', base);
    expect((await readLocalHandoff(base, 'story'))?.saved).toBeUndefined();
  });

  it('has the files that were open over a story, also one that went to a Memory', async () => {
    const beach = importText('surf.kml', '<kml><Placemark><name>Surf spot</name><Point><coordinates>2,1</coordinates></Point></Placemark></kml>');
    expect(beach.items).toHaveLength(1);
    const inMemory = { ...importText('pier.kml', '<kml/>'), saved: true };
    const broken = importText('photos.zip', 'not a map');
    expect(broken.error).toBeTruthy();
    await writeLocalHandoff(base, 'story', { ...base, items: beach.items }, null, { files: [beach, inMemory, broken] });
    expect((await readLocalHandoff(base, 'story'))?.files).toEqual([beach, inMemory]);
  });

  it('says so where this device has no room for it, which a browser reports without words', async () => {
    const full = Object.assign(new Error(''), { name: 'QuotaExceededError' });
    const change = { error: null as Error | null, onabort: () => {}, objectStore: () => ({
      put: () => queueMicrotask(() => { change.error = full; change.onabort(); }),
    }) };
    const opening = { onsuccess: () => {}, result: { transaction: () => change, close: () => {} } };
    vi.stubGlobal('indexedDB', { open: () => { queueMicrotask(() => opening.onsuccess()); return opening; } });
    await expect(writeLocalHandoff(base, 'story', base)).rejects.toThrow('There is no room on this device');
  });

  it('is deleted when the person leaves the headset view, not only hidden from this tab', async () => {
    await writeLocalHandoff(base, 'story', base);
    const marker = new Map(tab);
    expect(await readable(marker)).toBe(true);
    await clearLocalHandoff();
    expect(await readable(marker)).toBe(false);
  });

  it('is deleted at the next launch once it has expired, and not before', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    await writeLocalHandoff(base, 'story', base);
    const old = new Map(tab);
    vi.setSystemTime(Date.now() + 7 * 3_600_000);
    openTab();
    await writeLocalHandoff(base, 'story', base);
    const recent = new Map(tab);

    vi.setSystemTime(Date.now() + 2 * 3_600_000);
    await dropExpiredHandoffs();
    expect(await readable(recent)).toBe(true);
    // Back at the time it was made, its marker is good again. Only the copy is missing.
    vi.setSystemTime(Date.now() - 9 * 3_600_000);
    expect(await readable(old)).toBe(false);
  });
});
