/**
 * The scene adapter's provider construction.
 *
 * Nothing here renders — providers are built and inspected, exactly as
 * `basemaps.test.ts` does. Three things are worth pinning down because getting
 * them wrong fails *silently* on a globe:
 *
 *   - the tiling scheme (Cesium defaults to geographic; the open web is Web
 *     Mercator, so the requests are well-formed and address nothing),
 *   - the credit reaching the provider at all, since attribution is a condition
 *     of use for almost every source in the catalog,
 *   - the time dimension quantising to the day, so a clock tick does not
 *     rebuild the provider and throw the tile cache away.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';
import {
  ATLAS_LAYER_TAG,
  applyDataSourceAlpha,
  createImageryProvider,
  createLayerScene,
  isAtlasManagedImagery,
  resolveColour,
  resolvedDimensions,
} from '../src/layers/cesium.js';
import { layerFromCatalog, LAYER_CATALOG } from '../src/layers/catalog.js';
import type { AtlasLayer, LayerAttribution } from '../src/layers/model.js';

const layer = (over: Partial<AtlasLayer> = {}): AtlasLayer => ({
  id: 'l',
  name: 'L',
  format: 'xyz',
  url: 'https://tiles.example/{z}/{x}/{y}.png',
  visible: true,
  opacity: 1,
  order: 0,
  options: { tilingScheme: 'web-mercator' },
  ...over,
});

describe('imagery providers', () => {
  it('preserves custom terrain across a late base handshake and recovers on a failed root', async () => {
    const viewer = {
      scene: { requestRender: vi.fn() },
      imageryLayers: new Cesium.ImageryLayerCollection(),
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      isDestroyed: () => false,
    } as unknown as Cesium.Viewer;
    const custom = new Cesium.EllipsoidTerrainProvider();
    const base = new Cesium.EllipsoidTerrainProvider();
    const handshake = vi.spyOn(Cesium.CesiumTerrainProvider, 'fromUrl')
      .mockResolvedValue(custom as unknown as Cesium.CesiumTerrainProvider);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const scene = createLayerScene(viewer);
    try {
      const terrain = layer({ format: 'quantized-mesh', url: 'https://example.test/terrain' });
      scene.sync([terrain]);
      await Promise.resolve();
      scene.setBaseTerrain(base);
      expect(viewer.terrainProvider).toBe(custom);
      const tile = { level: 0, x: 0, y: 0, retry: false };
      custom.errorEvent.raiseEvent(tile);
      expect(tile.retry).toBe(true);
      custom.errorEvent.raiseEvent({ ...tile, retry: false });
      expect(viewer.terrainProvider).toBe(base);
      scene.sync([terrain]);
      expect(handshake).toHaveBeenCalledOnce();
      scene.sync([]);
      expect(custom.errorEvent.numberOfListeners).toBe(0);
      expect(viewer.terrainProvider).toBe(base);
    } finally {
      scene.destroy();
      handshake.mockRestore();
      warn.mockRestore();
    }
  });

  it('restores original vector opacity after dimming a loaded layer', () => {
    const ds = new Cesium.CustomDataSource();
    const pin = ds.entities.add({ point: { color: Cesium.Color.RED.withAlpha(0.6) } });
    const alpha = () => pin.point!.color!.getValue(Cesium.JulianDate.now()).alpha;
    applyDataSourceAlpha(ds, 0.5);
    expect(alpha()).toBeCloseTo(0.3);
    applyDataSourceAlpha(ds, 1);
    expect(alpha()).toBeCloseTo(0.6);
  });

  it('builds an XYZ template on the Web Mercator pyramid', () => {
    // Cesium's own default is geographic, which addresses entirely different
    // tiles — well-formed requests, a blank globe, nothing logged.
    const p = createImageryProvider(layer());
    expect(p).toBeInstanceOf(Cesium.UrlTemplateImageryProvider);
    expect(p.tilingScheme).toBeInstanceOf(Cesium.WebMercatorTilingScheme);
  });

  it('honours an explicit geographic scheme', () => {
    const p = createImageryProvider(layer({ options: { tilingScheme: 'geographic' } }));
    expect(p.tilingScheme).toBeInstanceOf(Cesium.GeographicTilingScheme);
  });

  it('flips the Y axis for TMS', () => {
    // TMS counts rows from the south. `{reverseY}` is Cesium's spelling of the
    // flip; without the rewrite the tiles load and the world is upside down.
    const p = createImageryProvider(layer({ format: 'tms', url: 'https://t.example/{z}/{x}/{y}.png' }));
    expect((p as Cesium.UrlTemplateImageryProvider).url).toContain('{reverseY}');
    expect((p as Cesium.UrlTemplateImageryProvider).url).not.toContain('{y}');
  });

  it('passes WMTS its layer, matrix set and static dimensions', () => {
    const p = createImageryProvider(layer({
      format: 'wmts',
      url: 'https://g.example/wmts/L/default/{Time}/GMC/{TileMatrix}/{TileRow}/{TileCol}.jpg',
      options: { wmtsLayer: 'L', tileMatrixSet: 'GMC', mimeType: 'image/jpeg', dimensions: { Time: '2019-04-01' } },
    })) as Cesium.WebMapTileServiceImageryProvider;
    expect(p).toBeInstanceOf(Cesium.WebMapTileServiceImageryProvider);
    // Cesium 1.143 keeps `layer` and `tileMatrixSetID` private — building the
    // provider at all is the assertion for those, since it throws when either
    // is missing. `dimensions` is exposed, and is the one this app substitutes.
    expect(p.dimensions).toEqual({ Time: '2019-04-01' });
    expect(p.tilingScheme).toBeInstanceOf(Cesium.WebMercatorTilingScheme);
  });

  it('reads the WMS layer names out of the URL when the options do not carry them', () => {
    const p = createImageryProvider(layer({
      format: 'wms',
      url: 'https://ows.example/wms?service=WMS&request=GetMap&layers=OSM-WMS',
      options: { tilingScheme: 'geographic' },
    })) as Cesium.WebMapServiceImageryProvider;
    // Case preserved: OGC parameter *names* are case-insensitive, values are not.
    expect(p.layers).toBe('OSM-WMS');
  });

  it('carries the credit onto the provider', () => {
    // Not decoration: ODbL, CC BY-SA and the OSM tile policy all make the
    // credit a condition of use.
    const credit = (over: Partial<LayerAttribution>) =>
      createImageryProvider(layer({ attribution: { text: '© OpenStreetMap contributors', licence: 'ODbL 1.0', ...over } })).credit!;
    expect(credit({}).showOnScreen).toBe(true);
    expect(credit({ onScreen: false }).showOnScreen).toBe(false);
    expect(credit({ url: 'https://www.openstreetmap.org/copyright' }).html)
      .toBe('<a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>');
  });

  it('keeps the words of a credit as words', () => {
    // A layer can come with a story that somebody else shared, and Cesium draws a credit as HTML.
    const html = (over: Partial<LayerAttribution>) =>
      createImageryProvider(layer({ attribution: { text: '<style>input { color: red }</style>', ...over } })).credit!.html;
    expect(html({})).toBe('&lt;style&gt;input { color: red }&lt;/style&gt;');
    expect(html({ text: 'A', url: 'https://a.example/" style="position:fixed;inset:0' }))
      .toBe('<a href="https://a.example/&quot;style=&quot;position:fixed;inset:0">A</a>');
    expect(html({ text: 'A', url: 'javascript:alert(1)' })).toBe('A');
  });

  it('gives a catalog map the links its source asks for, and only that map', () => {
    const streets = layerFromCatalog(LAYER_CATALOG.find((e) => e.id === 'eox-osm')!);
    const links = (l: AtlasLayer) => [...createImageryProvider(l).credit!.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(links(streets)).toEqual([
      'https://maps.eox.at', 'https://www.openstreetmap.org/copyright', 'https://eox.at', 'https://github.com/mapserver/basemaps',
    ]);
    expect(links({ ...streets, url: 'https://tiles.example/{z}/{x}/{y}.png', format: 'xyz' })).toEqual([streets.attribution!.url]);
  });

  it('builds every raster entry in the catalog', () => {
    for (const entry of LAYER_CATALOG) {
      const l = layerFromCatalog(entry);
      if (l.format === 'geojson' || l.format === 'kml' || l.format === 'czml') continue;
      if (l.format === '3d-tiles' || l.format === 'gaussian-splat' || l.format === 'quantized-mesh') continue;
      const p = createImageryProvider(l);
      const words = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
      expect(words(p.credit!.html), entry.id).toBe(words(entry.credit ?? entry.attribution.text));
      expect(p.credit?.showOnScreen, entry.id).toBe(true);
      expect(p.tilingScheme, entry.id).toBeInstanceOf(Cesium.WebMercatorTilingScheme);
    }
  });
});

describe('the time dimension', () => {
  const daily = layer({ options: { followsClock: true, dimensions: { Time: '2023-06-01' } } });

  it('quantises the clock to the day GIBS publishes', () => {
    expect(resolvedDimensions(daily, Date.UTC(2019, 3, 1, 13, 45))).toEqual({ Time: '2019-04-01' });
    // Same day, different instant → the same provider, so the tile cache
    // survives a scrub through the afternoon.
    expect(resolvedDimensions(daily, Date.UTC(2019, 3, 1, 23, 59))).toEqual({ Time: '2019-04-01' });
  });

  it('asks for the day at the place, not for the UTC day', () => {
    expect(resolvedDimensions(daily, Date.UTC(2024, 5, 9, 22, 30), 174.8)).toEqual({ Time: '2024-06-10' });
    expect(resolvedDimensions(daily, Date.UTC(2024, 5, 11, 6), -157.9)).toEqual({ Time: '2024-06-10' });
    // The last day of a source is a date already, wherever the story is.
    const ended = { ...daily, availability: { start: '2000-01-01T00:00:00Z', stop: '2020-01-31T23:59:59Z' } };
    expect(resolvedDimensions(ended, null, 174.8)).toEqual({ Time: '2020-01-31' });
  });

  it('asks for the last day of a source that has ended when no clock runs', () => {
    const terra = layerFromCatalog(LAYER_CATALOG.find((e) => e.id === 'gibs-modis-truecolor')!);
    expect(resolvedDimensions(terra, null)).toEqual({ Time: '2026-11-30' });
  });

  it('loads the pictures again for another day where the story is, and for nothing less', () => {
    const viewer = {
      scene: { requestRender: vi.fn() },
      imageryLayers: new Cesium.ImageryLayerCollection(),
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      isDestroyed: () => false,
    } as unknown as Cesium.Viewer;
    const scene = createLayerScene(viewer);
    const [auckland, sydney] = [174.8, 151.2];
    const at = (hour: number, lon: number) => {
      scene.sync([{ ...daily, format: 'wmts' }], Date.UTC(2024, 5, 10, hour), lon);
      return viewer.imageryLayers.get(0);
    };
    const tenth = at(9, auckland);
    expect(at(12, auckland)).toBe(tenth); // twenty minutes to midnight, by the sun
    expect(at(13, sydney)).toBe(tenth);
    const eleventh = at(13, auckland);
    expect(eleventh).not.toBe(tenth);
    expect(viewer.imageryLayers.length).toBe(1);
    expect((eleventh.imageryProvider as unknown as { dimensions: object }).dimensions).toEqual({ Time: '2024-06-11' });
  });

  it('leaves a static dimension alone', () => {
    const fixed = layer({ options: { dimensions: { Time: '2012-01-01' } } });
    expect(resolvedDimensions(fixed, Date.UTC(2019, 3, 1))).toEqual({ Time: '2012-01-01' });
    expect(resolvedDimensions(layer(), Date.UTC(2019, 3, 1))).toBeUndefined();
  });
});

describe('a layer whose source does not answer', () => {
  const setUp = () => {
    const viewer = {
      scene: { requestRender: vi.fn() },
      imageryLayers: new Cesium.ImageryLayerCollection(),
      dataSources: { add: vi.fn(async () => {}), remove: vi.fn() },
      creditDisplay: { addStaticCredit: vi.fn(), removeStaticCredit: vi.fn() },
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      isDestroyed: () => false,
    };
    const told = vi.fn();
    const scene = createLayerScene(viewer as unknown as Cesium.Viewer, (ids) => told([...ids]));
    return { viewer, scene, told };
  };
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('is reported once, and no longer after it is removed', async () => {
    const load = vi.spyOn(Cesium.GeoJsonDataSource, 'load').mockRejectedValue(new Error('blocked'));
    const { scene, told } = setUp();
    const walks = layer({ id: 'walks', format: 'geojson', url: 'https://example.test/walks.geojson' });
    scene.sync([walks], 0);
    await vi.waitFor(() => expect(told).toHaveBeenLastCalledWith(['walks']));
    scene.sync([walks], 1);
    expect(load).toHaveBeenCalledOnce();
    scene.sync([]);
    expect(told.mock.calls).toEqual([[['walks']], [[]]]);
  });

  it('is told apart from a map with a missing tile by its first picture', async () => {
    const { viewer, scene, told } = setUp();
    scene.sync([layer()]);
    const provider = viewer.imageryLayers.get(0).imageryProvider;
    provider.errorEvent.raiseEvent({});
    expect(told).toHaveBeenLastCalledWith(['l']);
    vi.spyOn(Cesium.ImageryProvider, 'loadImage').mockResolvedValue({} as ImageBitmap);
    await provider.requestImage(0, 0, 0);
    expect(told).toHaveBeenLastCalledWith([]);
    provider.errorEvent.raiseEvent({});
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('does not have Cesium prepare more squares than it shows, whatever its story says', () => {
    const { viewer, scene } = setUp();
    scene.sync([layer({ options: { minimumLevel: 22, maximumLevel: -1, tileWidth: 1, tileHeight: 1 } })]);
    const { imageryProvider } = viewer.imageryLayers.get(0);
    expect(imageryProvider.minimumLevel).toBe(0);
    expect(imageryProvider.maximumLevel).toBe(0);
    expect([imageryProvider.tileWidth, imageryProvider.tileHeight]).toEqual([128, 128]);
  });

  it('is not mounted again on every tick when Cesium refuses it', () => {
    const { viewer, scene, told } = setUp();
    vi.spyOn(viewer.imageryLayers, 'add').mockImplementation(() => { throw new Error('refused'); });
    scene.sync([layer()], 0);
    scene.sync([layer()], 1);
    expect(told.mock.calls).toEqual([[['l']]]);
    expect(console.error).toHaveBeenCalledOnce();
  });

  it('is not asked for while it is switched off, because it may be what stopped the map', async () => {
    const load = vi.spyOn(Cesium.GeoJsonDataSource, 'load').mockResolvedValue(new Cesium.GeoJsonDataSource());
    const { viewer, scene } = setUp();
    const walks = layer({ id: 'walks', format: 'geojson', url: 'https://example.test/walks.geojson', visible: false });
    scene.sync([walks, layer({ visible: false })], 0);
    expect(load).not.toHaveBeenCalled();
    expect(viewer.imageryLayers.length).toBe(0);
    scene.sync([{ ...walks, visible: true }], 0);
    await vi.waitFor(() => expect(viewer.dataSources.add).toHaveBeenCalledOnce());
    // It is only hidden when somebody switches it off now, and is back at once.
    scene.sync([walks], 0);
    scene.sync([{ ...walks, visible: true }], 0);
    expect(load).toHaveBeenCalledOnce();
    expect(viewer.dataSources.remove).not.toHaveBeenCalled();
  });

  it('puts the credit of a terrain on the map while it is the ground', () => {
    vi.spyOn(Cesium.CesiumTerrainProvider, 'fromUrl').mockReturnValue(new Promise(() => {}));
    const { viewer, scene } = setUp();
    scene.sync([layer({ format: 'quantized-mesh', url: 'https://example.test/terrain', attribution: { text: '© Survey' } })]);
    expect(viewer.creditDisplay.addStaticCredit.mock.calls[0]![0].html).toBe('© Survey');
    scene.sync([]);
    expect(viewer.creditDisplay.removeStaticCredit).toHaveBeenCalledOnce();
  });
});

describe('the lines of a web map', () => {
  const ronda = Cesium.Cartesian3.fromDegrees(-5.1671, 36.7423), auckland = Cesium.Cartesian3.fromDegrees(174.7633, -36.8485);
  const berlin = Cesium.Cartesian3.fromDegrees(13.4, 52.5);
  const now = Cesium.JulianDate.now();
  /** Mounts a map with these shapes, and gives back a look at the points that Cesium gets for them. */
  async function mount(...shapes: Cesium.Entity.ConstructorOptions[]) {
    const ds = new Cesium.KmlDataSource();
    for (const shape of shapes) ds.entities.add(shape);
    vi.spyOn(Cesium.KmlDataSource, 'load').mockResolvedValue(ds);
    const add = vi.fn(async () => {});
    const viewer = {
      scene: { requestRender: vi.fn() }, imageryLayers: new Cesium.ImageryLayerCollection(), dataSources: { add, remove: vi.fn() },
      terrainProvider: new Cesium.EllipsoidTerrainProvider(), isDestroyed: () => false,
    };
    const scene = createLayerScene(viewer as unknown as Cesium.Viewer);
    scene.sync([layer({ format: 'kml', url: 'https://example.test/routes.kml' })]);
    await vi.waitFor(() => expect(add).toHaveBeenCalledOnce());
    return { ds, lines: () => ds.entities.values.map((e) => (e.polyline ?? e.wall)!.positions!.getValue(now) as Cesium.Cartesian3[]) };
  }
  const degreesApart = (path: Cesium.Cartesian3[]) =>
    path.slice(1).map((p, i) => Cesium.Math.toDegrees(Cesium.Cartesian3.angleBetween(path[i]!, p)));
  afterEach(() => { vi.restoreAllMocks(); });

  it('to the other side of the Earth have a point halfway, for which Cesium would look forever', async () => {
    const { ds, lines } = await mount(
      { polyline: { positions: [berlin, ronda, auckland] } }, { wall: { positions: [ronda, auckland] } },
      { polyline: { positions: new Cesium.CallbackProperty(() => [ronda, auckland], false) } },
    );
    // What a KML file links to comes later.
    ds.entities.add({ polyline: { positions: [auckland, ronda] } });
    expect(lines().map((path) => path.length)).toEqual([4, 3, 3, 3]);
    for (const path of lines()) expect(Math.max(...degreesApart(path))).toBeLessThan(91);
    expect(Cesium.Cartesian3.distance(lines()[1]!.at(-1)!, auckland)).toBeLessThan(0.001);
  });

  it('leave out a point at a height that no place has, which would stop the map', async () => {
    const broken = [1e20, -3.4e38, 1e308].map((height) => Cesium.Cartesian3.fromDegrees(10, 40, height));
    const { lines } = await mount({ polyline: { positions: [berlin, ...broken, ronda] } }, { wall: { positions: broken } });
    expect(lines()).toEqual([[berlin, ronda], []]);
  });

  it('and an area whose north lies below its south, which would stop the map too, is turned over', async () => {
    const { west, south, east, north } = Cesium.Rectangle.fromDegrees(8.4, 47.3, 8.7, 47.5);
    const upsideDown = new Cesium.Rectangle(west, north, east, south);
    const { ds } = await mount(
      { rectangle: { coordinates: upsideDown } }, { rectangle: { coordinates: new Cesium.CallbackProperty(() => upsideDown, false) } },
      { rectangle: { coordinates: new Cesium.Rectangle(west, south, east, north) } },
      // Over the date line, west is more than east.
      { rectangle: { coordinates: new Cesium.Rectangle(3, south, -3, north) } },
    );
    expect(ds.entities.values.map((entity) => entity.rectangle!.coordinates!.getValue(now))).toEqual([
      ...Array.from({ length: 3 }, () => new Cesium.Rectangle(west, south, east, north)), new Cesium.Rectangle(3, south, -3, north)]);
  });

  it('are otherwise as the file has them, and so is a line that does not follow the shortest way', async () => {
    const near = [berlin, ronda], far = [ronda, auckland];
    const { lines } = await mount(
      { polyline: { positions: near } }, { wall: { positions: near } },
      { polyline: { positions: far, arcType: Cesium.ArcType.NONE } }, { polyline: { positions: far, arcType: Cesium.ArcType.RHUMB } },
      { wall: { positions: far, maximumHeights: [1000, 1000] } },
    );
    expect(lines()).toEqual([near, near, far, far, far]);
  });
});

describe('theme colours and the imagery tag', () => {
  it('falls back when a CSS custom property cannot be resolved', () => {
    // No document in Node — and the same path runs in a browser where the
    // variable is simply not defined.
    const fallback = Cesium.Color.fromCssColorString('#72ddd4');
    expect(resolveColour('var(--atlas-coral)', fallback).equals(fallback)).toBe(true);
    expect(resolveColour('var(--nope, #ff0000)', fallback).equals(Cesium.Color.RED)).toBe(true);
    expect(resolveColour(undefined, fallback).equals(fallback)).toBe(true);
    expect(resolveColour('#00ff00', fallback).equals(Cesium.Color.LIME)).toBe(true);
  });

  it('recognises only the imagery layers this module owns', () => {
    // `CesiumStoryViewer`'s basemap swap clears "everything above index 0"; the
    // tag is what stops it taking the user's layers with it.
    const mine = new Cesium.ImageryLayer(createImageryProvider(layer()));
    const theirs = new Cesium.ImageryLayer(createImageryProvider(layer()));
    (mine as unknown as Record<string, unknown>)[ATLAS_LAYER_TAG] = 'l';
    expect(isAtlasManagedImagery(mine)).toBe(true);
    expect(isAtlasManagedImagery(theirs)).toBe(false);
  });
});

describe('who a KML layer lets follow the view', () => {
  it('is only a layer the user added themselves', () => {
    const load = vi.spyOn(Cesium.KmlDataSource, 'load').mockReturnValue(new Promise(() => {}));
    const viewer = {
      scene: { requestRender: vi.fn(), camera: {}, canvas: {} },
      imageryLayers: new Cesium.ImageryLayerCollection(),
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      creditDisplay: { addStaticCredit: vi.fn() },
      isDestroyed: () => false,
    } as unknown as Cesium.Viewer;
    const kml = (id: string, over: Partial<AtlasLayer>) =>
      layer({ id, format: 'kml', url: `https://example.test/${id}.kml`, ...over });
    createLayerScene(viewer).sync([
      kml('added', { addedByUser: true }),
      kml('from-a-file', {}),
      kml('from-a-story', { fromStoryId: '' }),
      kml('both', { addedByUser: true, fromStoryId: 's' }),
    ]);
    const options = new Map(load.mock.calls.map(([url, o]) => [url, o as object]));
    const at = (id: string) => options.get(`https://example.test/${id}.kml`);
    expect(at('added')).toHaveProperty('camera');
    expect(at('added')).toHaveProperty('canvas');
    for (const id of ['from-a-file', 'from-a-story', 'both']) {
      expect(at(id)).not.toHaveProperty('camera');
      expect(at(id)).not.toHaveProperty('canvas');
    }
    load.mockRestore();
  });

  it('is one from an older Atlas as soon as they add it again', () => {
    const load = vi.spyOn(Cesium.KmlDataSource, 'load').mockReturnValue(new Promise(() => {}));
    const viewer = {
      scene: { requestRender: vi.fn(), camera: {}, canvas: {} },
      imageryLayers: new Cesium.ImageryLayerCollection(),
      terrainProvider: new Cesium.EllipsoidTerrainProvider(),
      creditDisplay: { addStaticCredit: vi.fn() },
      isDestroyed: () => false,
    } as unknown as Cesium.Viewer;
    const scene = createLayerScene(viewer);
    const kept = layer({ id: 'buses', format: 'kml', url: 'https://example.test/buses.kml' });
    scene.sync([kept]);
    scene.sync([{ ...kept, opacity: 0.5 }]);
    scene.sync([{ ...kept, addedByUser: true }]);
    scene.sync([{ ...kept, addedByUser: true }]);
    expect(load.mock.calls.map(([, options]) => 'camera' in (options as object))).toEqual([false, true]);
    load.mockRestore();
  });
});

describe('credits', () => {
  it('are rebuilt for every Credit once this module is loaded', () => {
    const element = Object.getOwnPropertyDescriptor(Cesium.Credit.prototype, 'element');
    expect(element?.configurable).toBe(true);
    expect(String(element?.get)).toContain('rebuildCredit');
  });
});

describe('the camera', () => {
  // As the wheel does it exactly in the middle of the map.
  it('stays where it is when it is turned around no axis', () => {
    const { Cartesian3 } = Cesium;
    const camera = Object.assign(Object.create(Cesium.Camera.prototype) as Cesium.Camera, {
      position: new Cartesian3(7e6, 0, 0), direction: new Cartesian3(-1, 0, 0), up: new Cartesian3(0, 0, 1), right: new Cartesian3(0, 1, 0),
      _adjustOrthographicFrustum: () => {},
    });
    camera.rotate(new Cartesian3(), 0.1);
    expect(camera.position).toEqual(new Cartesian3(7e6, 0, 0));
    camera.rotate(Cartesian3.UNIT_Z, Math.PI / 2);
    expect([camera.position.x, camera.position.y].map((metres) => Math.round(metres))).toEqual([0, -7e6]);
  });
});

describe('a layer picked from the catalog', () => {
  it('counts as added by the user', () => {
    for (const entry of LAYER_CATALOG) expect(layerFromCatalog(entry).addedByUser).toBe(true);
  });
});
