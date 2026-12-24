import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { byMouse } from '../src/ui/keyboardPlace.js';
import { MapLayers } from '../src/ui/MapLayers.js';
import type { SatelliteSource } from '../src/renderers/openMaps.js';
import { all, mount } from './mount.js';

vi.mock('../src/ui/keyboardPlace.js', { spy: true });

function basemapPanel(source: SatelliteSource, sceneMode?: '3d' | '2d' | 'columbus'): string {
  const noop = () => {};
  return renderToStaticMarkup(createElement(MapLayers, {
    open: true,
    basemap: 'imagery',
    satelliteSource: source,
    sunLighting: false,
    sceneMode,
    buildings: !!sceneMode,
    buildingsAvailable: !!sceneMode,
    onBasemap: noop,
    onToggleSun: noop,
    onToggleBuildings: noop,
    onToggle: noop,
    onClose: noop,
  }));
}

describe('Satellite source label', () => {
  it('names ion when its imagery supplies the default map', () => {
    const html = basemapPanel('ion');
    expect(html).toContain('Cesium ion World Imagery');
    expect(html).not.toContain('Sentinel-2 cloudless');
  });

  it('names the open map when no key is set or ion failed', () => {
    expect(basemapPanel('eox')).toContain('Sentinel-2 cloudless 2016');
  });

  it('leaves 3D buildings out of a build that has none', () => {
    const html = basemapPanel('eox');
    expect(html).not.toContain('3D buildings');
    expect(html).toContain('class="lay-opt active"');
  });

  it.each(['2d', 'columbus'] as const)('pauses buildings and tells the reader why in %s', mode => {
    const html = basemapPanel('ion', mode);
    expect(html).toContain('Switch to 3D to see buildings');
    expect(html).toMatch(/class="lay-row" aria-pressed="false" disabled=""/);
    expect(html).not.toContain('Hidden while 3D buildings are on');
  });

  it('shows the active Google layer again once back on the 3D globe', () => {
    const html = basemapPanel('ion', '3d');
    expect(html).toContain('Google Photorealistic 3D Tiles');
    expect(html).toContain('Hidden while 3D buildings are on');
    expect(html).toContain('Choose a map below to turn off 3D buildings');
    expect(html).not.toContain('class="lay-opt active"');
    expect(html).toContain('class="lay-row" aria-pressed="false" disabled=""');
  });
});

describe('the keyboard in the menu', () => {
  afterEach(() => vi.unstubAllGlobals());

  function open() {
    const page = new EventTarget();
    vi.stubGlobal('window', page);
    vi.stubGlobal('document', new EventTarget());
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    const none = () => {};
    const onClose = vi.fn();
    const menu = mount(createElement(MapLayers, {
      open: true, basemap: 'imagery', sunLighting: false, buildings: false, buildingsAvailable: false,
      onBasemap: none, onToggleSun: none, onToggleBuildings: none, onToggle: none, onClose,
      offline: { viewer: null, active: null, select: none },
    }));
    const button = (name: string) => all(menu.page, 'button').find((b) => [b.props['aria-label'], b.props.className].includes(name))!;
    return { ...menu, press: (key: string) => page.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key })), onClose, button };
  }

  it('stays on the Map button when the menu closes', () => {
    const { press, onClose, button, unmount } = open();
    const opener = button('Map layers');
    opener.focus = vi.fn();
    button('Close map menu').props.onClick();
    expect([onClose, opener.focus].map((f) => vi.mocked(f).mock.calls.length)).toEqual([1, 1]);
    press('Escape');
    expect([onClose, opener.focus].map((f) => vi.mocked(f).mock.calls.length)).toEqual([2, 2]);
    // After a click the arrows and the space bar are for the map again.
    vi.mocked(byMouse).mockReturnValueOnce(true);
    button('Close map menu').props.onClick();
    expect([onClose, opener.focus].map((f) => vi.mocked(f).mock.calls.length)).toEqual([3, 2]);
    unmount();
  });

  it('goes with the offline maps, and comes back to their row', async () => {
    const frames: (() => void)[] = [];
    vi.stubGlobal('requestAnimationFrame', (then: () => void) => frames.push(then));
    const { page, button, unmount } = open();
    page.children[0]!.querySelector = (name) => button(name.slice(1)) ?? button(`lay-row ${name.slice(1)}`);
    for (const [pressed, there] of [['lay-row offline-entry', 'offline-back'], ['offline-back', 'lay-row offline-entry']] as const) {
      button(pressed).props.onClick();
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      const focus = vi.spyOn(button(there), 'focus');
      for (const then of frames.splice(0)) then();
      expect(focus).toHaveBeenCalledOnce();
    }
    unmount();
  });
});
