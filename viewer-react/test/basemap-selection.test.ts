import { describe, expect, it } from 'vitest';
import * as Cesium from 'cesium';
import { resolveBasemap } from '../src/renderers/basemaps.js';
import { selectBasemapLayers } from '../src/renderers/basemapSelection.js';
import { ATLAS_LAYER_TAG } from '../src/layers/cesium.js';

const layer = () => new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
  url: 'https://example.test/{z}/{x}/{y}.png',
}));

describe('basemap changes with an ion token', () => {
  it('shows the actual offline floor for Natural Earth and restores ion for Satellite', () => {
    const collection = new Cesium.ImageryLayerCollection();
    const offline = layer();
    const ion = layer();
    const user = layer();
    (user as unknown as Record<string, unknown>)[ATLAS_LAYER_TAG] = 'user-tiles';
    collection.add(offline);
    collection.add(ion);
    collection.add(user);
    const mounted = { offline, ion, ionExpected: true };

    selectBasemapLayers(collection, resolveBasemap('streets'), mounted);
    expect(ion.show).toBe(false);
    expect(collection.length).toBe(4);
    expect(collection.get(3)).toBe(user);

    selectBasemapLayers(collection, resolveBasemap('natural'), mounted);
    expect(ion.show).toBe(false);
    expect(collection.length).toBe(3);
    expect(collection.get(0)).toBe(offline);
    expect(collection.get(2)).toBe(user);

    selectBasemapLayers(collection, resolveBasemap('imagery'), mounted);
    expect(ion.show).toBe(true);
    expect(collection.length).toBe(3);
    expect(collection.get(0)).toBe(offline);
    expect(collection.get(2)).toBe(user);
  });

  it('uses its own satellite overlay when ion failed', () => {
    const collection = new Cesium.ImageryLayerCollection();
    const offline = layer();
    collection.add(offline);

    selectBasemapLayers(collection, resolveBasemap('imagery'), {
      offline, ion: null, ionExpected: false,
    });

    expect(collection.length).toBe(2);
    expect(collection.get(0)).toBe(offline);
    expect(collection.get(1).imageryProvider).toBeInstanceOf(Cesium.UrlTemplateImageryProvider);
  });

  // NASA's picture under a map that ends at 85° looked like a hole in the Arctic.
  it('takes the bundled globe away at the North Pole under a map that ends before it', () => {
    const collection = new Cesium.ImageryLayerCollection();
    const offline = layer();
    collection.add(offline);
    const mounted = { offline, ion: null, ionExpected: false };
    const cut = (id: string) => {
      selectBasemapLayers(collection, resolveBasemap(id), mounted);
      return offline.cutoutRectangle && Cesium.Math.toDegrees(offline.cutoutRectangle.south);
    };
    for (const id of ['imagery', 'streets', 'terrain']) {
      expect(cut(id), id).toBeCloseTo(85.05, 2);
      expect(Cesium.Color.fromCssColorString(resolveBasemap(id).polarSea!), id).toBeDefined();
    }
    expect(cut('natural')).toBeUndefined();
    // NASA's daily pictures show ice, night or nothing there, so no one color fits.
    expect(cut('gibs')).toBeUndefined();
  });

  it('credits the bundled globe on the map only while it is the map', () => {
    const collection = new Cesium.ImageryLayerCollection();
    const offline = new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
      url: 'https://example.test/{z}/{x}/{y}.png', credit: new Cesium.Credit('Blue Marble'),
    }));
    collection.add(offline);
    const mounted = { offline, ion: null, ionExpected: false };
    const credited = (id: string) => {
      selectBasemapLayers(collection, resolveBasemap(id), mounted);
      return offline.imageryProvider.credit.showOnScreen;
    };
    expect(credited('natural')).toBe(true);
    expect(credited('imagery')).toBe(false);
    expect(credited('natural')).toBe(true);
  });
});
