import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MapLayers } from '../src/ui/MapLayers.js';

function basemapPanel(source: 'ion' | 'esri'): string {
  const noop = () => {};
  return renderToStaticMarkup(createElement(MapLayers, {
    open: true,
    basemap: 'imagery',
    satelliteSource: source,
    sunLighting: false,
    buildings: false,
    buildingsAvailable: false,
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
});
