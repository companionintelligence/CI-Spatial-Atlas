import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Rail } from '../src/ui/Shell.js';

const noop = () => {};

function render(interopEnabled: boolean): string {
  return renderToStaticMarkup(createElement(Rail, {
    onFrameAll: noop,
    onPeople: noop,
    peopleOpen: false,
    onCollections: noop,
    collectionsOpen: false,
    scrapbookCount: 0,
    onPresent: noop,
    onInterop: noop,
    interopOpen: false,
    canPresent: true,
    importedCount: 0,
    onDraw: noop,
    drawing: false,
    onScenes: noop,
    scenesOpen: false,
    sceneCount: 0,
    authoring: false,
    interopEnabled,
  }));
}

describe('local data entry on the bundled demo', () => {
  it('keeps Import & export available when scene authoring is hidden', () => {
    const html = render(true);
    expect(html).toContain('aria-label="Import &amp; export"');
    expect(html).not.toContain('aria-label="Draw on the globe"');
  });

  it('still hides import when the chrome policy disables it', () => {
    expect(render(false)).not.toContain('aria-label="Import &amp; export"');
  });
});
