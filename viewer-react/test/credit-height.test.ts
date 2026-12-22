/**
 * Map credits are a licence term. On a phone they wrap, and the time bar used to cover the first
 * lines of them whenever 3D buildings were off.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Viewer } from 'cesium';
import { watchCreditHeight } from '../src/ui/creditHeight.js';

afterEach(() => { vi.unstubAllGlobals(); });

function setup() {
  const style = { setProperty: vi.fn(), removeProperty: vi.fn() };
  const container = { closest: () => ({ style }) };
  const viewer = { creditDisplay: { container }, isDestroyed: () => false } as unknown as Viewer;
  const observe = vi.fn();
  const disconnect = vi.fn();
  let resize!: (entries: { contentRect: { height: number } }[]) => void;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: typeof resize) { resize = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  return { viewer, container, style, observe, disconnect, resize: (height: number) => { resize([{ contentRect: { height } }]); } };
}

describe('room for the map credits', () => {
  it('follows the credits as they wrap, whatever the map is', () => {
    const { viewer, container, style, observe, resize } = setup();
    watchCreditHeight(viewer);
    expect(observe).toHaveBeenCalledWith(container);
    resize(47.5);
    expect(style.setProperty).toHaveBeenLastCalledWith('--atlas-credit-height', '48px');
    resize(16);
    expect(style.setProperty).toHaveBeenLastCalledWith('--atlas-credit-height', '26px');
  });

  it('stops when the map goes', () => {
    const { viewer, style, disconnect } = setup();
    watchCreditHeight(viewer)?.();
    expect(disconnect).toHaveBeenCalledOnce();
    expect(style.removeProperty).toHaveBeenCalledWith('--atlas-credit-height');
  });

  it('waits for a map', () => {
    expect(watchCreditHeight(null)).toBeUndefined();
  });
});
