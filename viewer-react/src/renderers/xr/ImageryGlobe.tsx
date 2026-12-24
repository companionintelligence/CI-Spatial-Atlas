import { LocalPrecipitation } from './LocalPrecipitation.js';
import type { HistoricalAtmospherePreset } from '../historicalAtmosphere.js';
/** Stream satellite imagery at orbital scale and Google photorealistic
 * tiles near a selected place. Both paths supply in-scene credits. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR } from '@react-three/xr';
import { BackSide, CanvasTexture, DoubleSide, LinearMipmapLinearFilter, Mesh, MeshBasicMaterial, NoColorSpace, RepeatWrapping, SRGBColorSpace, TextureLoader, Vector2, type Object3D } from 'three';
import { TileCompressionPlugin, XYZTilesPlugin } from '3d-tiles-renderer/plugins';
import { TilesRenderer as TilesRendererImpl } from '3d-tiles-renderer/three';
import { EARTH_RADIUS_M, playerHeight, playerToEarth } from './worldTransform.js';
import { sunDirectionEarth } from './skyTime.js';
import { cloudNoise, ORBIT_CLOUDS, WeatherSky, weatherUniforms } from './WeatherSky.js';
import type { WorldHandle } from './useGlobeLocomotion.js';
import { CityDetail, filterTileMap, photoTileBudget } from './tileQuality.js';
import { RooftopSurface } from './rooftop.js';
import { syncTileCameras } from './tileCameras.js';
import { createTileHealth, recordTileError, recordTileModel, sceneDetailState, type DetailState } from './tileHealth.js';
import { loadInSession, retryFailedTiles } from './tileQueue.js';
import { watchTileAttributions } from './tileAttributions.js';
import { isPhotorealSource, isSavedSource, tilePolicy, type TileSource } from './tilePolicy.js';
import { MAP_CREDIT, savedMap } from '../../offline/maps.js';
import { satelliteTiles } from '../openMaps.js';
import { savedTilesPlugin } from './savedTiles.js';
import { tileAccessFailure, registerPhotorealAuth } from './tileAuth.js';

/** WGS84 polar radius over equatorial radius — the ellipsoid's flattening. */
const POLAR_RATIO = 6_356_752.314245 / 6_378_137;

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
const mapsKey = env.VITE_GOOGLE_MAPS_API_KEY?.trim() ?? '';
const ionToken = env.VITE_CESIUM_ION_TOKEN?.trim() ?? '';
const satellite = satelliteTiles();

/** Cesium ships these Natural Earth II tiles with Atlas already. Level 1 is a
 * 1024 × 512 whole-Earth image, available locally while network tiles stream.
 * Named by address, not through Cesium, which a headset never downloads. */
const BASEMAP_URL = `${env.BASE_URL}cesium/Assets/Textures/NaturalEarthII/`;
const BASEMAP_LEVELS = [1, 2] as const;

export interface ImageryGlobeProps {
  source: TileSource;
  timeMs: () => number;
  conditionsAt: { lat: number; lon: number } | null;
  weatherPreset?: HistoricalAtmospherePreset | null;
  /** Base screen-space error in pixels, refined locally at city scale. */
  errorTarget?: number;
  onAttributions?: (lines: string[]) => void;
  /** Called when the chosen source cannot load, so the caller can fall back. */
  onFailed?: (source: TileSource, allowIon?: boolean) => void;
  onDetail?: (state: DetailState) => void;
  world: WorldHandle;
  sky: boolean;
}

// XYZTilesPlugin gives every raster vertex a geodetic normal in Earth
// coordinates. Shading there keeps dawn in the same place from orbit to
// street level, even once the viewer has passed through the atmosphere.
function rasterLighting() {
  const uniforms = weatherUniforms();
  const noise = uniforms.uNoise.value = cloudNoise();
  // Black until it arrives: no city lights and no glint, which is safe.
  const mask = new TextureLoader().load(new URL('../sky/earth-night-water.webp', import.meta.url).href);
  mask.colorSpace = NoColorSpace;
  mask.flipY = false;
  mask.wrapS = RepeatWrapping;
  mask.minFilter = LinearMipmapLinearFilter;
  uniforms.uEarthMask.value = mask;
  const shade = (body: boolean): MeshBasicMaterial['onBeforeCompile'] => shader => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = 'varying vec3 vAtlasNormal; varying vec3 vAtlasView;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      // Three's SphereGeometry has its poles along Y. Its parent mesh
      // rotates it by +90° on X to align it with the WGS84 tiles.
      `#include <begin_vertex>
       vAtlasNormal = ${body ? 'vec3(normal.x, -normal.z, normal.y)' : 'normal'};`,
    ).replace('#include <project_vertex>', '#include <project_vertex>\n vAtlasView = mvPosition.xyz;');
    shader.fragmentShader = `
      uniform vec3 uAtlasSun;
      uniform vec3 uAtlasPlace;
      uniform float uAtlasCloud;
      uniform float uAtlasHeight;
      uniform float uAtlasMeters;
      uniform float uAtlasDrift;
      uniform vec3 uAtlasEye;
      uniform sampler2D uNoise;
      uniform sampler2D uEarthMask;
      ${ORBIT_CLOUDS}
      varying vec3 vAtlasView;
      varying vec3 vAtlasNormal;
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec3 n = normalize(vAtlasNormal);
      float daylight = dot(n, uAtlasSun);
      float night = 1.0 - smoothstep(-0.14, 0.12, daylight);
      float dusk = 1.0 - smoothstep(0.0, 0.18, abs(daylight));
      // An observation in one city must not overcast the whole planet.
      float overcast = uAtlasCloud * smoothstep(0.99985, 0.999995, dot(n, uAtlasPlace));
      outgoingLight *= mix(vec3(1.0), vec3(0.13, 0.20, 0.32), night);
      outgoingLight += vec3(0.095, 0.033, 0.010) * dusk * (1.0 - overcast);
      outgoingLight = mix(outgoingLight, vec3(dot(outgoingLight, vec3(0.21, 0.72, 0.07))) * 0.68, overcast * 0.56);
      // The view from space: city lights, sun glint and cloud shadow. Close to
      // the ground this branch costs nothing but the test.
      float orbit = smoothstep(120000.0, 520000.0, uAtlasHeight);
      if (orbit > 0.0) {
        vec2 lonLat = vec2(atan(n.y, n.x) * 0.15915494 + 0.5, asin(clamp(n.z, -1.0, 1.0)) * 0.31830989 + 0.5);
        // Pick the mip by hand. Implicit derivatives draw a seam at 180 degrees.
        float lod = log2(max(1.0, length(vAtlasView) * uAtlasMeters * 0.0009 / 19600.0));
        if (daylight < 0.02) {
          float lamps = textureLod(uEarthMask, vec2(lonLat.x, 0.5 - lonLat.y * 0.5), lod).r;
          outgoingLight += vec3(1.0, 0.66, 0.34) * lamps * (0.35 + lamps) * 1.4 * smoothstep(0.02, -0.16, daylight) * orbit;
        } else {
          vec2 q = cloudWarp(uNoise, cloudPlane(normalize(n + uAtlasSun * 0.0016), uAtlasDrift));
          float bank = cloudBank(texture2D(uNoise, q).r, 0.5) * (1.0 - smoothstep(0.93, 1.0, abs(n.z)));
          outgoingLight *= 1.0 - 0.34 * bank * orbit * smoothstep(0.02, 0.25, daylight);
          float water = textureLod(uEarthMask, vec2(lonLat.x, 1.0 - lonLat.y * 0.5), lod).r;
          vec3 toEye = normalize(uAtlasEye - n * 6371000.0);
          vec3 halfway = normalize(uAtlasSun + toEye);
          float nh = max(dot(n, halfway), 0.05);
          float glint = exp(-(1.0 - nh * nh) / (nh * nh) / 0.036) / (nh * nh * nh * nh * max(0.2, dot(n, toEye)));
          float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(halfway, toEye), 0.0), 5.0);
          outgoingLight += vec3(1.0, 0.95, 0.86) * min(glint * fresnel * 9.0 * daylight, 0.4) * water * (1.0 - bank) * orbit;
        }
      }
      // Aerial perspective over the distant ground. Use true metres so
      // changing the size of the globe cannot put the whole planet in fog.
      float nearby = 1.0 - smoothstep(25000.0, 175000.0, uAtlasHeight);
      float distanceM = length(vAtlasView) * uAtlasMeters;
      float haze = 1.0 - exp(-max(0.0, distanceM - 6800.0) * (0.000014 + 0.000011 * overcast));
      vec3 air = mix(vec3(0.41, 0.59, 0.74), vec3(0.014, 0.024, 0.052), night);
      air = mix(air, vec3(0.72, 0.39, 0.23), dusk * (0.56 - 0.30 * overcast));
      outgoingLight = mix(outgoingLight, air, nearby * haze * 0.65);
      #include <opaque_fragment>
    `);
  };
  return { uniforms, body: shade(true), tile: shade(false), dispose: () => { noise.dispose(); mask.dispose(); } };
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
function GlobeBody({ lighting }: { lighting: ReturnType<typeof rasterLighting> }) {
  const [texture, setTexture] = useState<CanvasTexture | null>(null);

  useEffect(() => {
    let live = true;
    const loadTile = (level: number, x: number, y: number): Promise<HTMLImageElement> =>
      new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error('Natural Earth tile unavailable'));
        image.src = `${BASEMAP_URL}${level}/${x}/${y}.jpg`;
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
      <meshBasicMaterial key={texture?.uuid ?? 'solid'} color={texture ? '#ffffff' : '#062434'} map={texture} side={DoubleSide}
        onBeforeCompile={lighting.body} customProgramCacheKey={() => 'atlas-raster-body'} />
    </mesh>
  );
}

/**
 * A thin shell of atmosphere. Physically it is a rim term — brightest where the
 * line of sight grazes the limb — which reads as the blue edge from orbit and
 * as horizon haze from the ground, from the same six lines.
 */
function Atmosphere({ uniforms }: { uniforms: ReturnType<typeof weatherUniforms> }) {
  return (
    <mesh rotation={[Math.PI / 2, 0, 0]} scale={[1, POLAR_RATIO, 1]} renderOrder={2}>
      <sphereGeometry args={[EARTH_RADIUS_M * 1.025, 96, 48]} />
      <shaderMaterial
        transparent
        depthWrite={false}
        side={BackSide}
        uniforms={uniforms}
        vertexShader={`
          varying vec3 vNormal;
          varying vec3 vView;
          varying vec3 vEarth;
          void main() {
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vView = -mv.xyz;
            vNormal = normalMatrix * normal;
            vEarth = vec3(normal.x, -normal.z, normal.y);
            gl_Position = projectionMatrix * mv;
          }
        `}
        fragmentShader={`
          uniform vec3 uAtlasSun;
          uniform float uAtlasHeight;
          varying vec3 vEarth;
          varying vec3 vNormal;
          varying vec3 vView;
          void main() {
            float grazing = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
            float solar = dot(normalize(vEarth), uAtlasSun);
            float day = smoothstep(-0.35, 0.30, solar);
            float dawn = 1.0 - smoothstep(0.0, 0.2, abs(solar));
            vec3 color = mix(vec3(0.06, 0.16, 0.37), vec3(0.27, 0.68, 1.0), day);
            color += dawn * vec3(0.60, 0.19, 0.01);
            gl_FragColor = vec4(color, pow(grazing, 3.0) * (0.48 + 0.42 * day) * smoothstep(95000.0, 160000.0, uAtlasHeight));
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
    const feed = tiles ? {
      read: () => tiles.getAttributions(),
      listen: (event: 'load-tileset' | 'tile-visibility-change', callback: () => void) => {
        tiles.addEventListener(event, callback);
        return () => tiles.removeEventListener(event, callback);
      },
    } : null;
    return watchTileAttributions(feed, extra, onAttributions);
    // `extra` is a literal array from the caller; depending on its contents
    // rather than its identity keeps this from re-subscribing every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tiles, onAttributions, extra.join('|')]);

}

const _drawingSize = new Vector2();

export function ImageryGlobe({ source, errorTarget = 8, onAttributions, onFailed, onDetail, world, sky, timeMs, conditionsAt, weatherPreset }: ImageryGlobeProps) {
  const google = isPhotorealSource(source);
  const lighting = useMemo(rasterLighting, []);
  useEffect(() => () => lighting.dispose(), [lighting]);
  const supported = useThree(state => state.gl.capabilities.getMaxAnisotropy());
  const [layer, setLayer] = useState<{ tiles: TilesRendererImpl; quality: CityDetail | null } | null>(null);
  const tiles = layer?.tiles ?? null;
  const credit = isSavedSource(source) ? MAP_CREDIT : source === 'satellite' ? satellite.creditText
    : source === 'ion-google' ? 'Google Maps · Cesium ion' : 'Google Maps';
  useAttributions(tiles, onAttributions, [credit]);

  // A coarse model can load successfully while every subsequent detail tile
  // fails. Keep fallback available after that first success, but require a
  // short burst of failures so a stray bad tile does not switch sources.
  const health = useRef(createTileHealth());

  const lastMotion = useRef(0);
  const lastModel = useRef(0);
  const detail = useRef<DetailState>('loading');
  const [generation, restart] = useState(0);
  const quietSince = useRef(0);
  const session = useXR((state) => state.session);
  useEffect(() => session && loadInSession(session), [session]);
  useEffect(() => {
    health.current = createTileHealth();
    lastModel.current = performance.now();
    quietSince.current = 0;
    detail.current = 'loading';
    onDetail?.('loading');

    const next = new TilesRendererImpl(source === 'satellite' ? satellite.url : undefined);
    next.errorTarget = google ? errorTarget : 1.5;
    // The library's defaults retain ~430 MB and thousands of models, beyond
    // a standalone browser's useful GPU budget. Evict unused content sooner.
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    const budget = photoTileBudget(google ? memory : undefined);
    next.lruCache.minBytesSize = 96 * 1024 * 1024;
    next.lruCache.maxBytesSize = budget.maxBytes;
    next.lruCache.minSize = 192;
    next.lruCache.maxSize = budget.maxTiles;
    next.downloadQueue.maxJobs = 4;
    next.parseQueue.maxJobs = 2;
    const surface = google ? new RooftopSurface(next.group) : undefined;
    const quality = surface ? new CityDetail(surface) : null;
    world.surface = surface;
    if (google && quality) {
      next.registerPlugin(quality);
      registerPhotorealAuth(next, source, source === 'ion-google' ? ionToken : mapsKey);
      next.registerPlugin(new TileCompressionPlugin({ disableMipmaps: false }));
    } else if (isSavedSource(source)) {
      next.registerPlugin(savedTilesPlugin(source));
    } else {
      // `levels` counts them from zero.
      next.registerPlugin(new XYZTilesPlugin({ levels: satellite.maximumLevel + 1, shape: 'ellipsoid', useRecommendedSettings: false }));
    }
    const loadError = (event: { tile: unknown | null; error: Error }) => {
      const reason = tileAccessFailure(event.error);
      if (recordTileError(health.current, reason === 'quota' || event.tile === null, performance.now())) {
        onFailed?.(source, reason === 'denied');
      }
    };
    const loadModel = ({ scene }: { scene: Object3D }) => {
      scene.traverse(node => {
        if (!(node instanceof Mesh)) return;
        if (Array.isArray(node.material)) node.material.forEach(material => filterTileMap(material, supported, budget.maxAnisotropy));
        else filterTileMap(node.material, supported, budget.maxAnisotropy);
        if (google || !(node.material instanceof MeshBasicMaterial)) return;
        node.material.onBeforeCompile = lighting.tile;
        node.material.customProgramCacheKey = () => 'atlas-raster-tile';
      });
      recordTileModel(health.current);
      lastModel.current = performance.now();
    };
    next.addEventListener('load-error', loadError);
    next.addEventListener('load-model', loadModel);
    const retry = () => retryFailedTiles(next);
    window.addEventListener('online', retry);
    setLayer({ tiles: next, quality });
    if (env.DEV) {
      (window as unknown as { __atlasTiles?: unknown }).__atlasTiles = {
        stats: () => ({ cameras: next.cameras.length, visible: next.visibleTiles.size, active: next.activeTiles.size,
          errorTarget: next.errorTarget, cacheMaxBytes: next.lruCache.maxBytesSize,
          detail: detail.current, loadProgress: next.loadProgress,
          maxDepth: Math.max(0, ...Array.from(next.visibleTiles, tile => tile.internal.depth)) }),
      };
    }
    // Browsers can terminate fetches before React unmounts the XR root.
    // Dispose first so the tile queue treats them as cancellations instead
    // of reporting a burst of failed loads while switching back to the map.
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      next.removeEventListener('load-error', loadError);
      next.removeEventListener('load-model', loadModel);
      window.removeEventListener('online', retry);
      if (world.surface === surface) delete world.surface;
      next.dispose();

      setLayer(null);
      delete (window as unknown as { __atlasTiles?: unknown }).__atlasTiles;
    };
    const resume = (event: PageTransitionEvent) => {
      if (released && event.persisted) restart(n => n + 1);
    };
    world.releaseImagery = release;
    window.addEventListener('pagehide', release);
    window.addEventListener('pageshow', resume);
    return () => {
      window.removeEventListener('pagehide', release);
      window.removeEventListener('pageshow', resume);
      if (world.releaseImagery === release) delete world.releaseImagery;
      release();
    };
  }, [source, google, errorTarget, onFailed, onDetail, lighting, supported, world, generation]);

  useFrame((state) => {
    if (world.inStreet) return;
    const { uAtlasSun, uAtlasCloud, uAtlasPlace } = lighting.uniforms;
    const ms = timeMs();
    const { motion, transform, head } = world;
    sunDirectionEarth(ms, uAtlasSun.value);
    playerToEarth(transform, head, lighting.uniforms.uAtlasEye.value);
    lighting.uniforms.uAtlasHeight.value = playerHeight(transform, head);
    lighting.uniforms.uAtlasMeters.value = 1 / transform.scale;
    lighting.uniforms.uAtlasDrift.value = (ms / 86400000 % 32) * 0.03125;
    uAtlasCloud.value = conditionsAt ? weatherPreset?.cloudCover ?? 0 : 0;
    if (conditionsAt) {
      const lat = conditionsAt.lat * Math.PI / 180;
      const lon = conditionsAt.lon * Math.PI / 180;
      uAtlasPlace.value.set(Math.cos(lat) * Math.cos(lon), Math.cos(lat) * Math.sin(lon), Math.sin(lat));
    }
    if (!tiles) return;
    const { gl, camera } = state;
    const presenting = gl.xr.isPresenting;
    const eyes = presenting ? gl.xr.getCamera().cameras : null;
    const size = presenting ? gl.getDrawingBufferSize(_drawingSize) : state.size;
    syncTileCameras(tiles, camera, eyes, size);
    const now = performance.now();
    if (motion?.vection && motion.vection > 0.2) lastMotion.current = now;
    const moving = now - lastMotion.current < 350;
    if (layer?.quality) {
      layer.quality.updateFocus(tiles, presenting ? gl.xr.getCamera() : camera,
        lighting.uniforms.uAtlasEye.value, transform.quaternion, now, moving, errorTarget);
    } else {
      tiles.errorTarget = moving ? 5 : 1.5;
    }
    tiles.group.updateWorldMatrix(true, true);
    tiles.update();
    const stateNow = sceneDetailState(tiles.visibleTiles.size, tiles.loadProgress, moving,
      health.current.fallbackRequested && health.current.recentErrors > 0,
      now - Math.max(lastModel.current, lastMotion.current));
    if (google && stateNow === 'limited' && !tiles.visibleTiles.size && recordTileError(health.current, true, now)) {
      onFailed?.(source);
    }
    if (stateNow !== 'ready') quietSince.current = 0;
    else if (!quietSince.current) quietSince.current = now;
    if (stateNow !== detail.current && (!quietSince.current || now - quietSince.current > 300)) {
      detail.current = stateNow;
      onDetail?.(stateNow);
    }
  }, -50);

  return (
    <>
      <GlobeBody lighting={lighting} />
      {tiles && <primitive object={tiles.group} />}
      <Atmosphere uniforms={lighting.uniforms} />
      <WeatherSky uniforms={lighting.uniforms} sky={sky} />
      {sky && weatherPreset && weatherPreset.precipitation.intensity > 0 &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches &&
        <LocalPrecipitation uniforms={lighting.uniforms} preset={weatherPreset} />}
    </>
  );
}

export function initialTilePolicy() {
  const wanted = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('tiles');
  return tilePolicy(wanted, !!mapsKey, !!ionToken, savedMap());
}
