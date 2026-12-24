import * as Cesium from 'cesium';
import { toCartesians, toGeoPoint } from '../authoring/pick.js';
import { guardRootTileStalls, watchTerrainFailure } from '../renderers/terrain.js';
import { safeHref } from '../ui/safeUrl.js';
import { catalogCredit } from './catalog.js';
import { dayAt, isAvailableAt, isStoryLayer, parseInstant, sortLayers, type AtlasLayer, type LayerOptions } from './model.js';
import { drawWholeWords } from '../renderers/wholeWords.js';
import { installSafeCredits } from './safeCredits.js';

/**
 * The layer stack → the Cesium scene.
 *
 * One object owns every layer Atlas mounts, so the viewer component stays a
 * component: `createLayerScene(viewer)` once, `sync(layers, timeMs, lon)` whenever
 * the stack or the clock changes, `destroy()` on unmount. No React in here, and
 * no Cesium anywhere else in `src/layers` — this is the only file that has to
 * be loaded in a browser with a WebGL context, which is what keeps the rest of
 * the model unit-testable.
 *
 * ## Diffing, not rebuilding
 *
 * `sync` compares each layer against a fingerprint of the things that decide
 * *what gets fetched* (format, URL, provider options, resolved time). If those
 * are unchanged, only the cheap properties are touched — `show`, `alpha` and
 * position in the collection. Rebuilding a provider on every render would throw
 * away Cesium's tile cache and make a slider drag re-download the planet.
 *
 * ## Graceful degradation
 *
 * Every mount is wrapped: a layer that fails to load logs once and leaves the
 * rest of the scene alone. That is the guarantee `renderers/basemaps.ts` makes
 * for imagery and this file extends to user-supplied sources, which are far
 * more likely to be wrong — a typo'd tileset URL must not take the globe down.
 */

/**
 * Marks the imagery layers this module owns.
 *
 * `CesiumStoryViewer` removes its old basemap overlay when the choice changes.
 * Without a marker it would take our layers with it, and they would silently
 * disappear the first time someone switched basemap. The tag is a plain
 * property so it survives without subclassing Cesium's type.
 */
export const ATLAS_LAYER_TAG = '__atlasLayerId';

/** True for an imagery layer mounted by this module. Use it in any code that
 *  sweeps `viewer.imageryLayers`, so a basemap swap leaves user layers alone. */
export function isAtlasManagedImagery(layer: Cesium.ImageryLayer): boolean {
  return typeof (layer as unknown as Record<string, unknown>)[ATLAS_LAYER_TAG] === 'string';
}

export interface LayerScene {
  /** A default terrain handshake may finish after a custom terrain is active. */
  setBaseTerrain(provider: Cesium.TerrainProvider): void;
  /** Apply a stack. Safe to call on every render; it diffs. `lon` is where the story is at that
   *  time: a daily picture has the date of the place. */
  sync(layers: readonly AtlasLayer[], atMs?: number | null, lon?: number): void;
  /** Remove everything this scene mounted and restore the original terrain. */
  destroy(): void;
}

interface Mounted {
  fingerprint: string;
  shown: boolean;
  opacity: number;
  imagery?: Cesium.ImageryLayer;
  dataSource?: Cesium.DataSource;
  tileset?: Cesium.Cesium3DTileset;
  stopTerrain?: () => void;
  /** Set while an async mount is in flight; cleared if it is superseded. */
  cancelled?: boolean;
  credit?: Cesium.Credit;
}

/**
 * Resolve a colour that may be a CSS custom property reference.
 *
 * The catalog writes `var(--atlas-coral)` rather than a hex literal so layer
 * colours stay part of the one theme in `theme/atlas.css`. Cesium needs a real
 * colour, so the variable is read off the document at mount time, with the
 * fallback used when there is no document (tests, workers) or the variable is
 * not defined.
 */
export function resolveColour(value: string | undefined, fallback: Cesium.Color): Cesium.Color {
  if (!value) return fallback;
  const varMatch = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.*?)\s*)?\)$/.exec(value.trim());
  let literal = value.trim();
  if (varMatch) {
    const name = varMatch[1]!;
    let resolved = '';
    try {
      resolved = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    } catch { /* no DOM */ }
    literal = resolved || (varMatch[2] ?? '');
    if (!literal) return fallback;
  }
  try {
    return Cesium.Color.fromCssColorString(literal) ?? fallback;
  } catch {
    return fallback;
  }
}

const tilingSchemeFor = (o: LayerOptions | undefined): Cesium.TilingScheme =>
  // Web Mercator unless told otherwise: Cesium defaults to geographic, and
  // essentially every {z}/{x}/{y} source on the open web is Mercator. Taking
  // the library's default is the documented blank-globe bug (see basemaps.ts).
  o?.tilingScheme === 'geographic' ? new Cesium.GeographicTilingScheme() : new Cesium.WebMercatorTilingScheme();

/**
 * A query parameter, matched case-insensitively.
 *
 * OGC names are case-insensitive by specification and real services write them
 * every way there is. A KVP WMTS endpoint already carries `layer=` and
 * `tilematrixset=` in its own query, so reading them back is better than
 * handing Cesium an empty string and letting it build `&layer=`.
 */
function urlParam(url: string, name: string): string | undefined {
  try {
    const want = name.toLowerCase();
    for (const [k, v] of new URL(url.replace(/\{[^}]*\}/g, '_')).searchParams) {
      if (k.toLowerCase() === want && v) return v;
    }
  } catch { /* a template URL that will not parse has no query to read */ }
  return undefined;
}

// Before any credit is drawn.
installSafeCredits();
drawWholeWords();

// A wheel turned or a pinch made exactly in the middle of the map asks Cesium to turn the camera around an
// axis without a direction. The camera would then stand nowhere, and the map stops for good.
const { rotate } = Cesium.Camera.prototype;
Cesium.Camera.prototype.rotate = function turn(axis, angle) {
  if (Cesium.Cartesian3.magnitudeSquared(axis) > 0) rotate.call(this, axis, angle);
};

const MARKUP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const asText = (text: string) => text.replace(/[&<>"']/g, (character) => MARKUP[character]!);

/** Cesium reads a credit as HTML. A layer can come with somebody else's story, so its words stay words. */
const creditFor = ({ attribution, url }: AtlasLayer): Cesium.Credit | undefined => {
  if (!attribution?.text) return undefined;
  const text = asText(attribution.text);
  const link = safeHref(attribution.url);
  return new Cesium.Credit(
    catalogCredit(url) ?? (link ? `<a href="${asText(link)}">${text}</a>` : text),
    attribution.onScreen !== false,
  );
};

/**
 * The date a time-dimensioned layer should ask for, quantised to the day.
 *
 * NASA GIBS publishes one granule per day. Substituting the exact clock instant
 * would rebuild the provider on every tick and throw the tile cache away sixty
 * times a second; the day is the granularity the data actually has.
 */
export function resolvedDimensions(
  layer: AtlasLayer, atMs: number | null | undefined, lon?: number,
): Record<string, string> | undefined {
  const dims = layer.options?.dimensions;
  if (!layer.options?.followsClock) return dims;
  // Without a clock, the newest day there is.
  const day = atMs == null || !Number.isFinite(atMs)
    ? dayAt(Math.min(Date.now(), parseInstant(layer.availability?.stop) ?? Infinity)) : dayAt(atMs, lon);
  return { ...dims, Time: day };
}

/** With the camera and canvas, a file that a KML layer links to is asked for the part of the map in
 *  view, which tells its server where the user is looking. Only a layer that the user added gets them. */
const tellsView = (layer: AtlasLayer): boolean => layer.format === 'kml' && !!layer.addedByUser && !isStoryLayer(layer);

/** Everything that decides what gets fetched. Change it and the provider is
 *  rebuilt; leave it and only show/alpha/order are touched. */
function fingerprint(layer: AtlasLayer, atMs: number | null | undefined, lon?: number): string {
  return JSON.stringify([layer.format, layer.url, layer.options ?? null, resolvedDimensions(layer, atMs, lon) ?? null, tellsView(layer)]);
}

/** The smaller the pictures, the more of them Cesium prepares. A story that names a tiny size must
 *  not end the page. */
const tileSize = (pixels: unknown): number => Math.min(4096, Math.max(128, Number(pixels) || 256));

/** Build the imagery provider for a raster layer. Throws on a URL Cesium
 *  refuses; the caller degrades gracefully around it. */
export function createImageryProvider(layer: AtlasLayer, atMs?: number | null, lon?: number): Cesium.ImageryProvider {
  const o = layer.options ?? {};
  const dimensions = resolvedDimensions(layer, atMs, lon);
  const credit = creditFor(layer);
  const common = {
    ...(credit ? { credit } : {}),
    ...(o.maximumLevel != null ? { maximumLevel: Math.max(0, Number(o.maximumLevel) || 0) } : {}),
    ...(o.tileWidth ? { tileWidth: tileSize(o.tileWidth) } : {}),
    ...(o.tileHeight ? { tileHeight: tileSize(o.tileHeight) } : {}),
  };

  switch (layer.format) {
    case 'wmts':
      return new Cesium.WebMapTileServiceImageryProvider({
        url: layer.url,
        layer: o.wmtsLayer ?? urlParam(layer.url, 'layer') ?? '',
        style: o.wmtsStyle ?? urlParam(layer.url, 'style') ?? 'default',
        tileMatrixSetID: o.tileMatrixSet ?? urlParam(layer.url, 'tilematrixset') ?? 'GoogleMapsCompatible',
        format: o.mimeType ?? 'image/jpeg',
        tilingScheme: tilingSchemeFor(o),
        ...(o.subdomains ? { subdomains: o.subdomains } : {}),
        ...(dimensions ? { dimensions } : {}),
        ...common,
      });
    case 'wms':
      return new Cesium.WebMapServiceImageryProvider({
        url: layer.url,
        layers: o.wmsLayers ?? urlParam(layer.url, 'layers') ?? '',
        parameters: {
          format: o.mimeType ?? 'image/png',
          // Transparency by default for an overlay: a WMS that returns opaque
          // white where it has no data hides the entire basemap under it.
          transparent: o.transparent !== false,
          ...(o.wmsStyles ? { styles: o.wmsStyles } : {}),
        },
        tilingScheme: tilingSchemeFor(o),
        ...common,
      });
    case 'tms':
      // TMS counts rows from the south; `{reverseY}` is Cesium's spelling of
      // the flip, so a `{-y}`/`{y}` template is rewritten rather than rejected.
      return new Cesium.UrlTemplateImageryProvider({
        url: layer.url.replace(/\{-y\}/gi, '{reverseY}').replace(/\{y\}/g, '{reverseY}'),
        tilingScheme: tilingSchemeFor(o),
        ...(o.subdomains ? { subdomains: o.subdomains } : {}),
        ...common,
      });
    case 'xyz':
    default:
      return new Cesium.UrlTemplateImageryProvider({
        url: layer.url,
        tilingScheme: tilingSchemeFor(o),
        ...(o.subdomains ? { subdomains: o.subdomains } : {}),
        ...common,
      });
  }
}

/**
 * Dim a vector layer.
 *
 * A `DataSource` has no single alpha, so the alpha is pushed into each entity's
 * constant colours. Only constant colour materials are touched: an image or
 * grid material has no colour to multiply, and a time-varying property would
 * need a wrapper that fights whatever set it. Those keep their own appearance
 * rather than being half-converted — a partially applied opacity looks like a
 * rendering bug, and this way the slider simply has no effect on them.
 */
export function applyDataSourceAlpha(ds: Cesium.DataSource, alpha: number): void {
  // Retain each authored colour so a layer can be dimmed and restored,
  // including a polygon with its own translucent fill.
  const withAlpha = (property: Cesium.ConstantProperty) => {
    const original = authoredColors.get(property) ?? property.getValue(Cesium.JulianDate.now());
    if (!(original instanceof Cesium.Color)) return;
    authoredColors.set(property, original);
    property.setValue(Cesium.Color.fromAlpha(original, original.alpha * alpha));
  };
  for (const entity of ds.entities.values) {
    const point = entity.point;
    if (point?.color instanceof Cesium.ConstantProperty) {
      withAlpha(point.color);
    }
    const billboard = entity.billboard;
    if (billboard?.color instanceof Cesium.ConstantProperty) {
      withAlpha(billboard.color);
    }
    for (const graphic of [entity.polygon, entity.polyline, entity.ellipse, entity.rectangle, entity.corridor]) {
      const material = graphic?.material;
      if (material instanceof Cesium.ColorMaterialProperty && material.color instanceof Cesium.ConstantProperty) {
        withAlpha(material.color);
      }
    }
  }
}

const authoredColors = new WeakMap<Cesium.ConstantProperty, Cesium.Color>();

/**
 * Tells whether a map service has shown anything yet. A tile that is missing among
 * others is normal, and so is a map that covers only its own country: the first
 * picture that arrives settles it.
 */
function watchFirstPicture(provider: Cesium.ImageryProvider, failed: (yes: boolean) => void): void {
  const { requestImage } = provider;
  let seen = false;
  provider.requestImage = function (...tile) {
    const image = requestImage.apply(this, tile);
    void image?.then((picture) => {
      if (!picture || seen) return;
      seen = true;
      failed(false);
    }, () => {});
    return image;
  };
  provider.errorEvent.addEventListener(() => { if (!seen) failed(true); });
}

/**
 * Mount a stack of layers on a viewer and keep it in step.
 *
 * The returned object is the only handle: it holds every Cesium object it
 * created, so nothing leaks when the component unmounts and nothing else has to
 * know how a WMTS layer differs from a tileset.
 *
 * `onFailed` hears which layers have shown nothing because their source did not answer.
 */
export function createLayerScene(viewer: Cesium.Viewer, onFailed?: (ids: ReadonlySet<string>) => void): LayerScene {
  const mounted = new Map<string, Mounted>();
  const failed = new Set<string>();
  const setFailed = (id: string, yes: boolean) => {
    if (failed.has(id) === yes) return;
    if (yes) failed.add(id); else failed.delete(id);
    onFailed?.(new Set(failed));
  };
  // Captured before we touch anything, so `destroy()` puts the globe back the
  // way the viewer configured it — Atlas's terrain may be ion's, may be the
  // ellipsoid, and this module must not decide which.
  let baseTerrain = viewer.terrainProvider;
  let terrainOwner: string | null = null;
  let destroyed = false;
  /** Set by any mount/unmount, cleared by the render request in `sync`. */
  let sceneChanged = false;

  const alive = () => !destroyed && !viewer.isDestroyed();
  /** A paused render loop cannot see a property set or a collection change. */
  const nudge = () => { if (alive()) viewer.scene.requestRender(); };

  const unmount = (id: string) => {
    const m = mounted.get(id);
    if (!m) return;
    m.cancelled = true;
    m.stopTerrain?.();
    mounted.delete(id);
    setFailed(id, false);
    sceneChanged = true;
    if (!viewer.isDestroyed()) {
      if (m.imagery) viewer.imageryLayers.remove(m.imagery, true);
      if (m.dataSource) viewer.dataSources.remove(m.dataSource, true);
      if (m.tileset) viewer.scene.primitives.remove(m.tileset);
      if (m.credit) {
        try { viewer.creditDisplay.removeStaticCredit(m.credit); } catch { /* already gone */ }
      }
    }
    if (terrainOwner === id) {
      terrainOwner = null;
      if (!viewer.isDestroyed()) viewer.terrainProvider = baseTerrain;
    }
  };

  const mount = (layer: AtlasLayer, atMs: number | null | undefined, lon: number | undefined, fp: string) => {
    const record: Mounted = {
      fingerprint: fp, shown: layer.visible && isAvailableAt(layer, atMs, lon), opacity: layer.opacity,
    };
    mounted.set(layer.id, record);
    sceneChanged = true;
    /** Keeps the layer mounted: trying again on every clock tick would send a storm of requests. */
    const fail = (reason: unknown) => {
      if (!alive() || record.cancelled) return;
      console.error(`[atlas/layers] "${layer.name}" failed to load. The address may be wrong, or the server may not allow cross-origin reads`, reason);
      setFailed(layer.id, true);
    };
    /** For the kinds of layer that take no credit of their own. */
    const addCredit = () => {
      const credit = creditFor(layer);
      if (!credit) return;
      viewer.creditDisplay.addStaticCredit(credit);
      record.credit = credit;
    };

    switch (layer.format) {
      case 'xyz':
      case 'tms':
      case 'wmts':
      case 'wms': {
        try {
          const provider = createImageryProvider(layer, atMs, lon);
          watchFirstPicture(provider, (yes) => { if (!record.cancelled) setFailed(layer.id, yes); });
          // Not as the provider's own `minimumLevel`. Cesium prepares every square of that level at the
          // start, and a story with a high one would end the page. The ground is a level behind the map.
          const lowest = Number(layer.options?.minimumLevel);
          const imagery = new Cesium.ImageryLayer(provider, lowest > 1 ? { minimumTerrainLevel: lowest - 1 } : {});
          (imagery as unknown as Record<string, unknown>)[ATLAS_LAYER_TAG] = layer.id;
          viewer.imageryLayers.add(imagery);
          record.imagery = imagery;
        } catch (e) { fail(e); }
        return;
      }
      case 'geojson':
      case 'kml':
      case 'czml': {
        addCredit();
        void loadDataSource(layer, viewer)
          .then((ds) => {
            if (!alive() || record.cancelled) return;
            record.dataSource = ds;
            mendShapes(ds);
            ds.show = record.shown;
            applyVectorAppearance(ds, { ...layer, opacity: record.opacity });
            void viewer.dataSources.add(ds).then(() => {
              if (record.cancelled && !viewer.isDestroyed()) viewer.dataSources.remove(ds, true);
            });
            nudge();
          })
          .catch(fail);
        return;
      }
      case '3d-tiles':
      case 'gaussian-splat': {
        // Splats reach the scene as 3D Tiles, exactly as `czml.ts` already
        // hands both kinds to a `Cesium3DTileset`; the distinct kind is kept
        // for the story's vocabulary, not for a different loader.
        //
        // A tileset names its own source in `asset.copyright`, beside the layer's.
        addCredit();
        void Cesium.Cesium3DTileset.fromUrl(layer.url, { showCreditsOnScreen: layer.attribution?.onScreen !== false })
          .then((tileset) => {
            if (!alive() || record.cancelled) { tileset.destroy?.(); return; }
            record.tileset = tileset;
            tileset.show = record.shown;
            applyTilesetAppearance(tileset, record.opacity);
            viewer.scene.primitives.add(tileset);
            nudge();
          })
          .catch(fail);
        return;
      }
      case 'quantized-mesh': {
        addCredit();
        void Cesium.CesiumTerrainProvider.fromUrl(layer.url, { requestVertexNormals: true })
          .then((terrain) => {
            // Only the layer that is still the chosen terrain owner may apply
            // it: two terrain layers loading at once must not race, and the
            // user may have hidden this one while it was in flight.
            if (!alive() || record.cancelled || terrainOwner !== layer.id) return;
            viewer.terrainProvider = guardRootTileStalls(terrain);
            record.stopTerrain = watchTerrainFailure(viewer, terrain, () => {
              record.stopTerrain?.();
              record.stopTerrain = undefined;
              return baseTerrain;
            });
            nudge();
          })
          // The terrain that is already there stays: a globe without a surface would be far worse.
          .catch(fail);
        return;
      }
    }
  };

  const sync: LayerScene['sync'] = (layers, atMs = null, lon) => {
    if (!alive()) return;
    if (!terrainOwner || !mounted.get(terrainOwner)?.stopTerrain) baseTerrain = viewer.terrainProvider;
    const ordered = sortLayers(layers);
    const wanted = new Set(ordered.map((l) => l.id));

    for (const id of [...mounted.keys()]) if (!wanted.has(id)) unmount(id);

    // Terrain is exclusive — the globe has exactly one surface. The topmost
    // visible, in-window terrain layer wins, which makes the stack order mean
    // the same thing for terrain as it does for imagery.
    const terrainLayer = [...ordered].reverse().find(
      (l) => l.format === 'quantized-mesh' && l.visible && isAvailableAt(l, atMs, lon),
    );
    if (terrainOwner && terrainOwner !== terrainLayer?.id) unmount(terrainOwner);

    for (const layer of ordered) {
      const fp = fingerprint(layer, atMs, lon);
      const existing = mounted.get(layer.id);
      if (existing && existing.fingerprint !== fp) unmount(layer.id);
      const isTerrain = layer.format === 'quantized-mesh';
      if (isTerrain) {
        // A terrain layer is only "mounted" while it owns the surface.
        if (terrainLayer?.id === layer.id && terrainOwner !== layer.id) {
          terrainOwner = layer.id;
          mount(layer, atMs, lon, fp);
        }
        continue;
      }
      // One that is switched off waits until it is wanted. It may be the one that stopped the globe.
      if (layer.visible && !mounted.has(layer.id)) mount(layer, atMs, lon, fp);
    }

    // Cheap per-frame properties. `sync` runs on every clock tick as well as on
    // every stack edit, so each of these is compared before it is assigned:
    // Cesium fires change events and requests a render for a *set*, not for a
    // change, and a 4D app with a running clock would otherwise re-sort the
    // imagery collection sixty times a second to arrive at the same order.
    let changed = sceneChanged;
    sceneChanged = false;
    for (const layer of ordered) {
      const m = mounted.get(layer.id);
      if (!m) continue;
      const shown = layer.visible && isAvailableAt(layer, atMs, lon);
      m.shown = shown;
      if (m.opacity !== layer.opacity) {
        m.opacity = layer.opacity;
        if (m.dataSource) applyDataSourceAlpha(m.dataSource, layer.opacity);
        if (m.tileset) applyTilesetAppearance(m.tileset, layer.opacity);
        changed = true;
      }
      if (m.imagery) {
        if (m.imagery.show !== shown) { m.imagery.show = shown; changed = true; }
        if (m.imagery.alpha !== layer.opacity) { m.imagery.alpha = layer.opacity; changed = true; }
      }
      if (m.dataSource && m.dataSource.show !== shown) { m.dataSource.show = shown; changed = true; }
      if (m.tileset) {
        if (m.tileset.show !== shown) { m.tileset.show = shown; changed = true; }
      }
    }

    // Ordering, only when the collection is actually out of order. Raising each
    // in turn is the one primitive `ImageryLayerCollection` offers that does not
    // disturb the basemap sitting at index 0 — but it is a remove-and-insert
    // each time, so it is worth knowing whether it is needed.
    const ours = ordered
      .map((l) => mounted.get(l.id)?.imagery)
      .filter((i): i is Cesium.ImageryLayer => Boolean(i));
    const indices = ours.map((i) => viewer.imageryLayers.indexOf(i));
    // A layer that is no longer in the collection was removed by something else
    // — most likely a basemap swap that has not yet learned to skip ours (see
    // `isAtlasManagedImagery`). Forget it rather than raising a layer Cesium
    // does not hold, which throws; the next `sync` mounts it again.
    if (indices.some((i) => i < 0)) {
      for (const [id, m] of mounted) {
        if (m.imagery && viewer.imageryLayers.indexOf(m.imagery) < 0) mounted.delete(id);
      }
      viewer.scene.requestRender();
      return;
    }
    const inOrder = indices.every((v, i) => i === 0 || v > indices[i - 1]!)
      // …and all of ours above everything we do not own, or a basemap added
      // after them would cover the stack.
      && indices[0]! === viewer.imageryLayers.length - ours.length;
    if (ours.length && !inOrder) {
      for (const imagery of ours) viewer.imageryLayers.raiseToTop(imagery);
      changed = true;
    }

    // Property sets on Cesium objects are invisible to a paused render loop;
    // the viewer only redraws when something asks it to.
    if (changed) nudge();
  };

  return {
    sync,
    setBaseTerrain(provider) {
      if (!alive()) return;
      baseTerrain = provider;
      if (!terrainOwner || !mounted.get(terrainOwner)?.stopTerrain) {
        viewer.terrainProvider = provider;
        nudge();
      }
    },
    destroy() {
      for (const id of [...mounted.keys()]) unmount(id);
      destroyed = true;
    },
  };
}

async function loadDataSource(layer: AtlasLayer, viewer: Cesium.Viewer): Promise<Cesium.DataSource> {
  switch (layer.format) {
    case 'kml':
      return Cesium.KmlDataSource.load(layer.url, {
        ...(tellsView(layer) ? { camera: viewer.scene.camera, canvas: viewer.scene.canvas } : {}),
        clampToGround: layer.options?.clampToGround !== false,
      });
    case 'czml':
      return Cesium.CzmlDataSource.load(layer.url);
    default:
      return Cesium.GeoJsonDataSource.load(layer.url, {
        clampToGround: layer.options?.clampToGround === true,
      });
  }
}

/** Metres from the middle of the Earth. Nothing on a map is farther away. */
const FARTHEST = 60_000_000;

/** A line as Cesium can draw it: see `splitLongLegs`. Nearly every line is one already. */
function drawable(path: Cesium.Cartesian3[] | undefined): Cesium.Cartesian3[] | undefined {
  const { dot, magnitudeSquared } = Cesium.Cartesian3;
  const real = path?.filter((p) => magnitudeSquared(p) < FARTHEST ** 2) ?? [];
  if (real.some((p, i) => i > 0 && dot(real[i - 1]!, p) < 0)) return toCartesians(real.flatMap((p) => toGeoPoint(p) ?? []));
  return real.length === path?.length ? path : real;
}

/** An area whose north lies below its south, as a hand-written file can have it, stops Cesium. */
function upright(area: Cesium.Rectangle | undefined): Cesium.Rectangle | undefined {
  return area && area.north < area.south ? new Cesium.Rectangle(area.west, area.north, area.east, area.south) : area;
}

/** Cesium reads the file of a web map itself, and stops at some of the shapes that a file can have. */
function mendShapes(ds: Cesium.DataSource): void {
  const now = Cesium.JulianDate.now();
  const mended = <T,>(property: Cesium.Property, repair: (value: T | undefined) => T | undefined): Cesium.Property => (
    property.isConstant ? new Cesium.ConstantProperty(repair(property.getValue(now)))
      : new Cesium.CallbackProperty((time) => repair(property.getValue(time)), false));
  const mend = ({ polyline, wall, rectangle }: Cesium.Entity) => {
    // Lines of the other kinds do not follow the shortest way.
    const shortest = (polyline?.arcType?.getValue(now) ?? Cesium.ArcType.GEODESIC) === Cesium.ArcType.GEODESIC;
    if (polyline?.positions && shortest) polyline.positions = mended(polyline.positions, drawable);
    // A wall can have a list of heights beside its points.
    if (wall?.positions && !wall.maximumHeights && !wall.minimumHeights) wall.positions = mended(wall.positions, drawable);
    if (rectangle?.coordinates) rectangle.coordinates = mended(rectangle.coordinates, upright);
  };
  ds.entities.values.forEach(mend);
  // What a KML file links to comes later.
  ds.entities.collectionChanged.addEventListener((_, added) => { added.forEach(mend); });
}

/** Colour + opacity for a vector layer, re-applied whenever either changes. */
function applyVectorAppearance(ds: Cesium.DataSource, layer: AtlasLayer): void {
  const colour = resolveColour(layer.options?.colour, Cesium.Color.fromCssColorString('#72ddd4'));
  for (const entity of ds.entities.values) {
    if (entity.point && layer.options?.colour) entity.point.color = new Cesium.ConstantProperty(colour);
    if (entity.billboard && layer.options?.colour) entity.billboard.color = new Cesium.ConstantProperty(colour);
  }
  if (layer.opacity < 1) applyDataSourceAlpha(ds, layer.opacity);
}

/** Opacity for a tileset. Only set when it is actually asked for: a style
 *  overrides whatever the tileset author baked in, so a full-opacity layer must
 *  leave the authored appearance alone. */
function applyTilesetAppearance(tileset: Cesium.Cesium3DTileset, opacity: number): void {
  if (opacity >= 1) {
    if (tileset.style) tileset.style = undefined;
    return;
  }
  tileset.style = new Cesium.Cesium3DTileStyle({
    color: `color('#ffffff', ${opacity.toFixed(3)})`,
  });
}
