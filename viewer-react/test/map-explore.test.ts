import * as Cesium from 'cesium';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GlobeControls, exploreTarget } from '../src/ui/GlobeControls.js';
import { streetViewEmbedUrl } from '../src/memory/streetview.js';

const memory = { id: 'one', title: 'Waterfront', lat: 43, lon: -3 };
const place = { name: 'Station', latitude: 52, longitude: 3 };
const search = { label: 'Market', lat: 45, lon: -7 };

describe('map-level exploration', () => {
  it('keeps the explicit focus before using the camera and preserves memory identity', () => {
    expect(exploreTarget({ search, place, memory })).toEqual({ title: 'Market', lat: 45, lon: -7 });
    expect(exploreTarget({ place, memory })).toEqual({ title: 'Station', lat: 52, lon: 3 });
    expect(exploreTarget({ memory })).toBe(memory);
    expect(exploreTarget({ memory: { title: 'Unplaced' } })).toBeNull();
  });

  it('uses the map center for an unselected location and handles the sky', () => {
    const pick = vi.fn((_pixel: Cesium.Cartesian2): Cesium.Cartesian3 | undefined => Cesium.Cartesian3.fromDegrees(-32, -12));
    const viewer = {
      isDestroyed: () => false,
      camera: { getPickRay: () => undefined, pickEllipsoid: pick },
      scene: { globe: {}, canvas: { clientWidth: 390, clientHeight: 844 } },
    } as unknown as Cesium.Viewer;
    const point = exploreTarget({ viewer });
    expect(point?.lon).toBeCloseTo(-32);
    expect(point?.lat).toBeCloseTo(-12);
    expect(pick.mock.calls[0]?.[0]).toEqual({ x: 195, y: 422 });
    pick.mockReturnValue(undefined);
    expect(exploreTarget({ viewer })).toBeNull();
  });

  it('exposes both views without starting a request or leaking a coordinate on render', () => {
    const noop = () => {};
    const html = renderToStaticMarkup(createElement(GlobeControls, {
      onZoomIn: noop, onZoomOut: noop, onTilt: noop, onNorth: noop,
      explore: { memory, onPause: noop, onRooftop: noop, busy: false, model3D: true, offline: false },
    }));
    expect(html).toContain('Street View at Waterfront');
    expect(html).toContain('Rooftop view at Waterfront');
    expect(html).not.toMatch(/<iframe|googleapis|maps\/embed|43,-3/);
  });

  it('only widens the selected Street View area on request', () => {
    const normal = new URL(streetViewEmbedUrl(52, 3, 'example')!);
    const wider = new URL(streetViewEmbedUrl(52, 3, 'example', 1000)!);
    expect(normal.searchParams.get('radius')).toBe('120');
    expect(wider.searchParams.get('radius')).toBe('1000');
    expect(wider.searchParams.get('location')).toBe(normal.searchParams.get('location'));
  });
});
