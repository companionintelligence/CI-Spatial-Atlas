import { describe, expect, it } from 'vitest';
import { satelliteTiles } from '../src/renderers/openMaps.js';

describe('satelliteTiles', () => {
  it('draws the open EOX mosaic when no key is set', () => {
    const tiles = satelliteTiles({});
    expect(tiles.provider).toBe('eox');
    expect(tiles.url).toBe('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg');
    expect(tiles.licence).toBe('CC-BY-4.0');
    expect(tiles.maximumLevel).toBe(14);
  });

  it('credits the pictures with links, and without markup inside a headset', () => {
    const tiles = satelliteTiles({});
    expect(tiles.credit).toContain('href="https://creativecommons.org/licenses/by/4.0/"');
    expect(tiles.creditText).toBe(
      'Sentinel-2 cloudless 2016 by EOX IT Services GmbH (contains modified Copernicus Sentinel data 2016) — CC BY 4.0',
    );
  });

  it('draws Esri only with an ArcGIS key, and sends the key', () => {
    const tiles = satelliteTiles({ VITE_ARCGIS_API_KEY: ' a b ' });
    expect(tiles.provider).toBe('esri');
    expect(tiles.url).toBe(
      'https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=a%20b',
    );
    expect(tiles.creditText).toContain('Powered by Esri');
    expect(satelliteTiles({ VITE_ARCGIS_API_KEY: '  ' }).provider).toBe('eox');
  });

  it('honours a self-hosted mosaic', () => {
    const tiles = satelliteTiles({ VITE_EOX_TILE_URL: 'https://maps.example/wmts/', VITE_EOX_S2_LAYER: 's2cloudless-2021_3857' });
    expect(tiles.url).toBe('https://maps.example/wmts/s2cloudless-2021_3857/default/g/{z}/{y}/{x}.jpg');
    expect(tiles.licence).toBe('CC-BY-NC-SA-4.0');
  });
});
