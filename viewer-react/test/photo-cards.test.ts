/** The photo cards on the globe, and the buttons that people have to reach. */
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type { AtlasMemory } from '../src/model/atlasModel.js';
import { ScrapbookFrames } from '../src/ui/Overlays.js';
import { all, mount, settle } from './mount.js';

const pins: Record<string, { x: number; y: number }> = { Reykjavík: { x: 330, y: 78 }, Porto: { x: 200, y: 420 } };
vi.mock('cesium', () => ({
  Cartesian3: { fromDegrees: (_lon: number, lat: number) => lat },
  SceneTransforms: { worldToWindowCoordinates: (_scene: unknown, lat: number) => Object.values(pins)[lat] },
}));
vi.mock('../src/renderers/pinVisibility.js', () => ({ pinVisible: () => true, viewChanges: () => () => true }));
afterEach(() => vi.unstubAllGlobals());

const at = (left: number, top: number, right: number, bottom: number) =>
  ({ getBoundingClientRect: () => ({ left, top, right, bottom }) });

it('leave "Play journey" free, which stands beside the title on a phone', async () => {
  // It tells the size of what it observes, also when that does not change.
  vi.stubGlobal('ResizeObserver', class {
    constructor(private tell: () => void) {}
    observe() { queueMicrotask(this.tell); }
    disconnect() {}
  });
  vi.stubGlobal('MutationObserver', class { observe() {} disconnect() {} });
  const viewer = { isDestroyed: () => false, scene: {
    canvas: { clientWidth: 402, clientHeight: 874, ...at(0, 0, 402, 874) }, postRender: { addEventListener: () => () => {} },
  } };
  const memories = Object.keys(pins).map((title, lat) => ({ id: title, title, lat, lon: 0 }) as AtlasMemory);
  const cards = async (button: object | null) => {
    const title = { ...at(14, 70, 230, 150), querySelector: (what: string) => (what === '.start-journey' ? button : null) };
    const { page, unmount } = mount(createElement(ScrapbookFrames, { memories, onSelect() {}, viewer, title } as never));
    await settle();
    const shown = all(page, 'button').map((card) => card.props['aria-label']);
    unmount();
    return shown;
  };
  expect(await cards(null)).toEqual(['Reykjavík', 'Porto']);
  expect(await cards(at(272, 81, 388, 125))).toEqual(['Porto']);
});
