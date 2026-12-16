import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { SceneModeName } from '../src/renderers/CesiumStoryViewer.js';
import { TopBar } from '../src/ui/Shell.js';

function cycleButton(mode: SceneModeName): string {
  const html = renderToStaticMarkup(createElement(TopBar, {
    onSearch: () => {},
    onSceneMode: () => {},
    sceneMode: mode,
  }));
  const button = html.match(/<button\b[^>]*class="atlas-scenemode-cycle"[^>]*>.*?<\/button>/)?.[0];
  if (!button) throw new Error('Mobile projection control missing');
  return button;
}

describe('mobile projection control', () => {
  it.each([
    ['3d', '3D', 'Currently 3D globe; switch to 2D flat map'],
    ['2d', '2D', 'Currently 2D flat map; switch to 3D globe'],
    ['columbus', '2.5D', 'Currently 2.5D map with height; switch to 3D globe'],
  ] as const)('shows the current %s mode and names the next action', (mode, visible, action) => {
    const button = cycleButton(mode);
    expect(button).toContain(`>${visible}</button>`);
    expect(button).toContain(`aria-label="${action}"`);
    expect(button).toContain(`title="${action}"`);
    expect(button).toContain('data-label="View"');
  });
});
