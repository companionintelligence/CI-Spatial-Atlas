import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Story } from '@companion-atlas/story';
import {
  clearLocalHandoff, dropExpiredHandoffs, handedOverSaved, localHandoffScope, readLocalHandoff, writeLocalHandoff,
} from '../src/story/localHandoff.js';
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
    await writeLocalHandoff(base, 'story', base, null, true);
    expect([await readable(tab), handedOverSaved()]).toEqual([true, true]);
    await writeLocalHandoff(base, 'story', base);
    expect([await readable(tab), handedOverSaved()]).toEqual([true, false]);
    await clearLocalHandoff();
    expect(handedOverSaved()).toBe(false);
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
