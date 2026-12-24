import { describe, expect, it } from 'vitest';
import { satelliteTiles, EOX_STREETS, EOX_TERRAIN } from '../src/renderers/openMaps.js';

describe('satelliteTiles', () => {
  it('draws the open EOX mosaic when no key is set', () => {
    const tiles = satelliteTiles({});
    expect(tiles.provider).toBe('eox');
    expect(tiles.url).toBe('https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg');
    expect(tiles.licence).toBe('CC-BY-4.0');
    expect(tiles.maximumLevel).toBe(14);
  });

  it('credits the pictures in EOX’s own words, with links, and without markup inside a headset', () => {
    const tiles = satelliteTiles({});
    for (const link of ['https://cloudless.eox.at', 'https://eox.at', 'https://creativecommons.org/licenses/by/4.0/']) {
      expect(tiles.credit).toContain(`href="${link}"`);
    }
    expect(tiles.creditText).toBe(
      'EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 & 2017), CC BY 4.0',
    );
  });

  it('gives EOX’s drawn maps the credit and the links of their demo map', () => {
    const text = (credit: string) => credit.replace(/<[^>]+>/g, '');
    expect(text(EOX_STREETS.credit)).toBe('OpenStreetMap { Data © OpenStreetMap contributors, Rendering © EOX and MapServer }');
    expect(text(EOX_TERRAIN.credit)).toBe('Terrain Light { Data © OpenStreetMap contributors and others, Rendering © EOX }');
    for (const link of ['https://maps.eox.at', 'https://www.openstreetmap.org/copyright', 'https://maps.eox.at/#data', 'https://eox.at']) {
      expect(EOX_TERRAIN.credit).toContain(`href="${link}"`);
    }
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
