import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Story } from '@companion-atlas/story';
import { localHandoffScope, writeLocalHandoff } from '../src/story/localHandoff.js';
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
