/**
 * Real imagery on the immersive globe, streamed as 3D Tiles.
 *
 * Two sources, both real, chosen by `?tiles=`:
 *
 *  - **Esri World Imagery** (`esri`) through `XYZTilesPlugin` in ellipsoid mode,
 *    which turns an ordinary slippy-tile pyramid into a WGS84 globe with proper
 *    LOD. Keyless, and the same source the Cesium renderer's "Satellite"
 *    basemap uses (`basemaps.ts`), so both renderers show the same Earth.
 *  - **Google Photorealistic 3D Tiles** (`google`) when a Maps Platform key is
 *    configured — actual 3D geometry, which is what makes leaning in over a
 *    memory feel like Earth VR rather than a textured ball.
 *
 * `auto` (the default) prefers Google when a key exists and falls back to Esri
 * if that tileset fails to load, because a globe that silently renders nothing
 * is indistinguishable from a broken app — and the Maps Tiles API is a separate
 * enablement from the other Maps products this key is used for.
 *
 * Attribution is not optional for either source. Both are third-party imagery
 * whose terms require the credit, and in a headset there is no DOM to put it
 * in, so the attributions are lifted out to the caller to render in-scene.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { buildModuleUrl } from 'cesium';
import { BackSide, CanvasTexture, Color, DoubleSide, LinearMipmapLinearFilter, SRGBColorSpace, Vector2, type Camera, type Object3D } from 'three';
import { GoogleCloudAuthPlugin, TileCompressionPlugin, XYZTilesPlugin } from '3d-tiles-renderer/plugins';
import { TilesRenderer as TilesRendererImpl } from '3d-tiles-renderer/three';
import { EARTH_RADIUS_M } from './worldTransform.js';
import { syncTileCameras } from './tileCameras.js';

/** WGS84 polar radius over equatorial radius — the ellipsoid's flattening. */
const POLAR_RATIO = 6_356_752.314245 / 6_378_137;

const ESRI_URL =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const ESRI_CREDIT =
  'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community';
/** Esri's World Imagery cache tops out here; asking beyond it only 404s. */
const ESRI_MAX_LEVEL = 18;
/** Cesium ships these Natural Earth II tiles with Atlas already. Level 1 is a
 * 1024 × 512 whole-Earth image, available locally while network tiles stream. */
const BASEMAP_LEVELS = [1, 2] as const;

export type TileSource = 'esri' | 'google';

export interface ImageryGlobeProps {
  source: TileSource;
  /**
   * Screen-space error to aim for, in pixels. Higher is coarser: a headset
   * renders the scene twice at a high framerate, so the desktop-grade default
   * of ~6 buys detail nobody can hold still enough to see.
   */
  errorTarget?: number;
  onAttributions?: (lines: string[]) => void;
  /** Called when the chosen source cannot load, so the caller can fall back. */
  onFailed?: (source: TileSource) => void;
  /** Called when the first visible source model has arrived. */
  onReady?: () => void;
  /** Current comfort motion, used to lower tile work during movement. */
  motion?: { vection: number };
}

/**
 * The solid body of the planet, under the tiles.
 *
 * Tiles stream in over seconds; without this the globe is a scattering of
 * disconnected patches over empty space for the whole of that time, and you can
 * see straight through to pins on the far side.
 *
 * The 1% inset is not arbitrary. A raster tile is a subdivided plane pushed out
 * onto the ellipsoid, and its latitude rows are coarse — 15 spans across a
 * level-1 tile, so the surface chords dip ~7.9 km below true radius between
 * rows. At 0.999 the body sits 6.4 km down and punches through those dips as a
 * lattice of dark triangles across the imagery. 0.99 clears it with room to
 * spare and is still invisible from orbit and 64 km underfoot at street level.
 */
function GlobeBody() {
  const [texture, setTexture] = useState<CanvasTexture | null>(null);

  useEffect(() => {
    let live = true;
    const loadTile = (level: number, x: number, y: number): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Natural Earth tile unavailable'));
        image.src = buildModuleUrl(`Assets/Textures/NaturalEarthII/${level}/${x}/${y}.jpg`);
      });

    const upgrade = async (level: number) => {
      const columns = 2 ** (level + 1);
      const rows = 2 ** level;
      const images = await Promise.all(Array.from({ length: columns * rows }, (_, i) =>
        loadTile(level, i % columns, Math.floor(i / columns))));
      if (!live) return;
      const canvas = document.createElement('canvas');
      canvas.width = columns * 256;
      canvas.height = rows * 256;
      const context = canvas.getContext('2d');
      if (!context) return;
      // Natural Earth uses TMS rows (south first); canvas runs north first.
      images.forEach((image, i) => context.drawImage(image, (i % columns) * 256, (rows - 1 - Math.floor(i / columns)) * 256));
      const next = new CanvasTexture(canvas);
      next.colorSpace = SRGBColorSpace;
      next.generateMipmaps = true;
      next.minFilter = LinearMipmapLinearFilter;
      next.anisotropy = 4;
      next.needsUpdate = true;
      setTexture(next);
    };
    void (async () => {
      for (const level of BASEMAP_LEVELS) {
        try { await upgrade(level); } catch { break; }
      }
    })();

    return () => { live = false; };
  }, []);

  useEffect(() => () => texture?.dispose(), [texture]);

  return (
    <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1, POLAR_RATIO, 1]}>
      <sphereGeometry args={[EARTH_RADIUS_M * 0.99, 64, 32]} />
      {/* A material compiled before its map arrives has no USE_MAP shader
          define. Remount when the texture changes; otherwise its white base
          colour shows through every gap in the streamed tile mesh. */}
      <meshBasicMaterial key={texture?.uuid ?? 'solid'} color={texture ? '#ffffff' : '#062434'} map={texture} side={DoubleSide} />
    </mesh>
  );
}

/**
 * A thin shell of atmosphere. Physically it is a rim term — brightest where the
 * line of sight grazes the limb — which reads as the blue edge from orbit and
 * as horizon haze from the ground, from the same six lines.
 */
function Atmosphere() {
  const uniforms = useMemo(() => ({ uColor: { value: new Color('#7fd4e8') } }), []);
  return (
    <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1, POLAR_RATIO, 1]} renderOrder={2}>
      <sphereGeometry args={[EARTH_RADIUS_M * 1.02, 48, 24]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        side={BackSide}
        uniforms={uniforms}
        vertexShader={`
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vView = -mv.xyz;
            vNormal = normalMatrix * normal;
            gl_Position = projectionMatrix * mv;
          }
        `}
        fragmentShader={`
          uniform vec3 uColor;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float grazing = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
            gl_FragColor = vec4(uColor, pow(grazing, 3.0) * 0.9);
          }
        `}
      />
    </mesh>
  );
}

/** Pull the human-readable credits off a tile set as it loads. */
function useAttributions(tiles: TilesRendererImpl | null, onAttributions: ((lines: string[]) => void) | undefined, extra: string[]) {
  useEffect(() => {
    if (!onAttributions) return;
    const publish = () => {
      const lines = tiles
        ? tiles
            .getAttributions()
            .filter((a) => a.type === 'string' && a.value)
            .map((a) => String(a.value))
        : [];
      onAttributions([...extra, ...lines]);
    };
    publish();
    if (!tiles) return;
    tiles.addEventListener('load-tileset', publish);
    return () => tiles.removeEventListener('load-tileset', publish);
    // `extra` is a literal array from the caller; depending on its contents
    // rather than its identity keeps this from re-subscribing every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles, onAttributions, extra.join('|')]);

}

const _drawingSize = new Vector2();

export function ImageryGlobe({ source, errorTarget = 8, onAttributions, onFailed, onReady, motion }: ImageryGlobeProps) {
  const google = source === 'google';
  const [tiles, setTiles] = useState<TilesRendererImpl | null>(null);
  useAttributions(tiles, onAttributions, google ? ['Imagery © Google'] : [ESRI_CREDIT]);

  // A single failed tile is normal — a request is cancelled the moment the
  // viewer turns away from it. What is worth falling back over is a source that
  // never delivers anything at all, so count errors against successes and only
  // give up while the count of successes is still zero.
  const health = useRef({ errors: 0, loaded: 0 });
  const registered = useRef(new Set<Camera>());
  const lastMotion = useRef(0);
  useEffect(() => {
    health.current = { errors: 0, loaded: 0 };
    registered.current.clear();
    const next = new TilesRendererImpl(google ? undefined : ESRI_URL);
    next.errorTarget = google ? errorTarget : 3;
    // The library's defaults retain ~430 MB and thousands of models, beyond
    // a standalone browser's useful GPU budget. Evict unused content sooner.
    next.lruCache.minBytesSize = 96 * 1024 * 1024;
    next.lruCache.maxBytesSize = 160 * 1024 * 1024;
    next.lruCache.minSize = 192;
    next.lruCache.maxSize = 320;
    next.downloadQueue.maxJobs = 4;
    next.parseQueue.maxJobs = 2;
    if (google) {
      next.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: googleApiKey() ?? '', autoRefreshToken: true, useRecommendedSettings: false }));
      next.registerPlugin(new TileCompressionPlugin({ disableMipmaps: false }));
    } else {
      next.registerPlugin(new XYZTilesPlugin({ levels: ESRI_MAX_LEVEL, shape: 'ellipsoid', useRecommendedSettings: false }));
    }
    const loadError = (event: { tile: unknown | null }) => {
      health.current.errors++;
      if (health.current.loaded === 0 && (event.tile === null || health.current.errors >= 3)) onFailed?.(source);
    };
    const loadModel = (_event: { scene: Object3D }) => {
      health.current.loaded++;
      if (health.current.loaded === 1) onReady?.();
    };
    next.addEventListener('load-error', loadError);
    next.addEventListener('load-model', loadModel);
    setTiles(next);
    const env = (import.meta as unknown as { env: Record<string, unknown> }).env;
    if (env.DEV) {
      (window as unknown as { __atlasTiles?: unknown }).__atlasTiles = {
        stats: () => ({ cameras: next.cameras.length, visible: next.visibleTiles.size, active: next.activeTiles.size,
          errorTarget: next.errorTarget, cacheMaxBytes: next.lruCache.maxBytesSize }),
      };
    }
    return () => {
      next.removeEventListener('load-error', loadError);
      next.removeEventListener('load-model', loadModel);
      next.dispose();
      registered.current.clear();
      setTiles(null);
      delete (window as unknown as { __atlasTiles?: unknown }).__atlasTiles;
    };
  }, [source, google, errorTarget, onFailed, onReady]);

  useFrame((state) => {
    if (!tiles) return;
    const { gl, camera } = state;
    const presenting = gl.xr.isPresenting;
    const eyes = presenting ? gl.xr.getCamera().cameras : null;
    const size = presenting ? gl.getDrawingBufferSize(_drawingSize) : state.size;
    syncTileCameras(tiles, registered.current, camera, eyes, size);
    if (motion?.vection && motion.vection > 0.2) lastMotion.current = performance.now();
    const moving = performance.now() - lastMotion.current < 350;
    tiles.errorTarget = google
      ? (presenting ? (moving ? 18 : 10) : errorTarget)
      : (presenting ? (moving ? 8 : 4) : 3);
    tiles.group.updateWorldMatrix(true, true);
    tiles.update();
  }, -50);

  return (
    <>
      <GlobeBody />
      {tiles && <primitive object={tiles.group} />}
      <Atmosphere />
    </>
  );
}

/** The Maps Platform key, if one is configured. Never logged, never rendered. */
export function googleApiKey(): string | undefined {
  const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
  return env.VITE_GOOGLE_MAPS_API_KEY || undefined;
}

/** Resolve `?tiles=` against what is actually configured. */
export function initialTileSource(): TileSource {
  const preference = tilePreference();
  return preference !== 'esri' && preference !== 'hybrid' && googleApiKey() ? 'google' : 'esri';
}

/** `hybrid` saves tile memory by using Esri at orbit scale. */
export function tilePreference(): 'auto' | 'hybrid' | TileSource {
  const wanted = new URLSearchParams(window.location.search).get('tiles');
  return wanted === 'esri' || wanted === 'google' || wanted === 'hybrid' ? wanted : 'auto';
}
