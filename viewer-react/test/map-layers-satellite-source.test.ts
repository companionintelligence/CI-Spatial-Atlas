import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MapLayers } from '../src/ui/MapLayers.js';

function basemapPanel(source: 'ion' | 'esri', sceneMode?: '3d' | '2d' | 'columbus'): string {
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
    expect(html).not.toContain('Esri World Imagery');
  });

  it('names Esri for the keyless or failed ion fallback', () => {
    expect(basemapPanel('esri')).toContain('Esri World Imagery');
  });

  it('gives the operator setup guidance on a keyless deployment', () => {
    const html = basemapPanel('esri');
    expect(html).toContain('Connect Google Map Tiles or Cesium ion for Rooftop');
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
