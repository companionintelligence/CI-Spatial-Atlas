import * as Cesium from 'cesium';
import { loadSkyTables, volumeLevels, type SkyTables } from './kernel.js';
import { CLOUD_PASS, COMPOSITE_PASS } from './shaders.js';
import { cloudDeck, orbitalClouds, skyQuality, type SkyQuality } from './model.js';
import type { HistoricalAtmospherePreset } from '../historicalAtmosphere.js';

// Exported by the cesium bundle but absent from its declarations.
type GpuTexture = { destroy(): void; generateMipmap(): void };
const gpu = Cesium as unknown as {
  Texture: new (options: object) => GpuTexture;
  Texture3D: new (options: object) => GpuTexture;
  Sampler: new (options: object) => object;
};

export interface LocalSky {
  preset: HistoricalAtmospherePreset;
  lat: number;
  lon: number;
  /** Clouds and lightning hold still for a reader who asked for less motion. */
  still: boolean;
}

export interface SkyStage {
  /** Draw this place's weather, or `null` for a clear sky. */
  setLocal(local: LocalSky | null): void;
  /** 0..1, how strongly the local weather shows. Zero away from the place. */
  setWeight(weight: number): void;
  /** Light the cloud from inside. The caller owns the timing. */
  flash(strength: number, east: number, north: number): void;
  setSunLit(lit: boolean): void;
  setQuality(quality: SkyQuality): void;
  destroy(): void;
}

const STEPS: Record<SkyQuality, { air: number; cloud: number; light: number }> = {
  high: { air: 18, cloud: 60, light: 5 },
  medium: { air: 12, cloud: 36, light: 4 },
  low: { air: 8, cloud: 22, light: 3 },
};

/** Cesium's own copy of the globe's depth, taken in each frame before it wipes the depth
 * buffer for everything that stands on the ground. White, which reads as nothing drawn,
 * where a frame has none. */
function groundDepth(scene: Cesium.Scene): object {
  const { context } = scene as unknown as { context: {
    uniformState: { globeDepthTexture?: object }; defaultTexture: object;
  } };
  return context.uniformState.globeDepthTexture ?? context.defaultTexture;
}

function softwareRenderer(scene: Cesium.Scene): boolean {
  const gl = (scene as unknown as { context?: { _gl?: WebGL2RenderingContext } }).context?._gl;
  if (!gl?.getExtension) return true;
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(name);
}

export function skySupported(scene: Cesium.Scene): boolean {
  const context = (scene as unknown as { context?: { webgl2?: boolean; depthTexture?: boolean } }).context;
  return Boolean(context?.webgl2 && context.depthTexture && gpu.Texture3D && typeof Worker !== 'undefined') &&
    !softwareRenderer(scene);
}

function upload(scene: Cesium.Scene, tables: SkyTables, earth: ImageBitmap) {
  const context = (scene as unknown as { context: object }).context;
  const { LINEAR, LINEAR_MIPMAP_LINEAR } = Cesium.TextureMinificationFilter as unknown as Record<string, number>;
  const wrap = Cesium as unknown as { TextureWrap: { REPEAT: number; CLAMP_TO_EDGE: number } };
  const linear = Cesium.TextureMagnificationFilter.LINEAR;
  const table = (data: Uint8Array, width: number, height: number) => new gpu.Texture({
    context, flipY: false, source: { width, height, arrayBufferView: data },
    sampler: new gpu.Sampler({ minificationFilter: LINEAR, magnificationFilter: linear }),
  });
  const [base, ...mipLevels] = volumeLevels(tables);
  const { REPEAT, CLAMP_TO_EDGE } = wrap.TextureWrap;
  const map = new gpu.Texture({
    context, source: earth,
    // The mask is grey; the browser already flipped it for createImageBitmap.
    flipY: false, preMultiplyAlpha: false,
    sampler: new gpu.Sampler({
      wrapS: REPEAT, wrapT: CLAMP_TO_EDGE,
      minificationFilter: LINEAR_MIPMAP_LINEAR, magnificationFilter: linear,
    }),
  });
  map.generateMipmap();
  return {
    uTransmittance: table(tables.transmittance, 256, 64),
    uMultiscatter: table(tables.multiscatter, 32, 32),
    uEarth: map,
    uVolume: new gpu.Texture3D({
      context, flipY: false, pixelFormat: Cesium.PixelFormat.RG,
      source: { width: tables.size, height: tables.size, depth: tables.size, arrayBufferView: base, mipLevels },
      sampler: new gpu.Sampler({
        wrapS: REPEAT, wrapT: REPEAT, wrapR: REPEAT,
        minificationFilter: LINEAR_MIPMAP_LINEAR, magnificationFilter: linear,
      }),
    }),
  };
}

/** Compile both passes before they are attached. Cesium stops its render loop
 * for good when a shader fails inside a frame, so a driver that rejects one of
 * these must be found out here, while the stock sky is still up. */
function compiles(scene: Cesium.Scene): boolean {
  type Program = { allUniforms: unknown };
  const { context } = scene as unknown as { context: {
    createViewportQuadCommand(source: unknown, options: object): { shaderProgram: Program & { destroy(): void } };
  } };
  const { ShaderSource } = Cesium as unknown as { ShaderSource: new (options: object) => unknown };
  try {
    for (const source of [CLOUD_PASS, COMPOSITE_PASS]) {
      const { shaderProgram } = context.createViewportQuadCommand(
        new ShaderSource({ defines: ['LOG_DEPTH'], sources: [source] }), {});
      // Reading the uniforms is what makes Cesium compile and link.
      const ok = Boolean(shaderProgram.allUniforms);
      shaderProgram.destroy();
      if (!ok) return false;
    }
    return true;
  } catch { return false; }
}

/**
 * Replace Cesium's stock sky and ground haze with one physically based pass
 * that knows the depth of the scene.
 *
 * Resolves to `null` wherever the pass cannot run (WebGL 1, no WebAssembly
 * SIMD, a software renderer): the stock atmosphere is only switched off once
 * every resource is on the GPU, so a failure at any point leaves the globe as
 * it was. The pass draws in 3D only and hands back the stock sky in 2D.
 */
export async function mountSkyStage(viewer: Cesium.Viewer, signal: AbortSignal): Promise<SkyStage | null> {
  const { scene } = viewer;
  if (!skySupported(scene)) return null;
  const [tables, earth] = await Promise.all([
    loadSkyTables(),
    fetch(new URL('./earth-night-water.webp', import.meta.url)).then(async (response) => {
      if (!response.ok) throw new Error(`Earth mask returned ${response.status}`);
      return createImageBitmap(await response.blob(), { imageOrientation: 'flipY' });
    }),
  ]);
  if (signal.aborted || viewer.isDestroyed() || !compiles(scene)) { earth.close(); return null; }

  const textures = upload(scene, tables, earth);
  earth.close();
  let quality = STEPS[skyQuality(navigator)];
  let local: LocalSky | null = null;
  let deck = cloudDeck(null);
  let weight = 0, wind = 0, before = 0, flash = 0;
  let sunLit = 1, banks = 0, pixel = 0.001;
  const site = new Cesium.Cartesian3();
  const place = new Cesium.Cartographic();
  const offset = new Cesium.Cartesian3();
  const camera = new Cesium.Cartesian3();
  const east = new Cesium.Cartesian3(1, 0, 0), north = new Cesium.Cartesian3(0, 1, 0), up = new Cesium.Cartesian3(0, 0, 1);
  const flashAt = new Cesium.Cartesian3();
  // Decks at sea level would sit inside the ground in Mexico City or Cusco. The
  // hills of a place arrive after the place was chosen, so go on asking.
  let ground = 0, askAgain = 0;
  const findGround = () => {
    const height = scene.globe.getHeight(place);
    if (height !== undefined && Number.isFinite(height)) ground = Math.max(0, height) / 1000;
  };

  const shared = {
    uTransmittance: () => textures.uTransmittance,
    uMultiscatter: () => textures.uMultiscatter,
    uVolume: () => textures.uVolume,
    uGround: () => groundDepth(scene),
    uAirSteps: () => quality.air,
    uSunLit: () => sunLit,
    uCover: () => deck.cover,
    uBase: () => deck.base + ground,
    uTop: () => deck.top + ground,
    uLocal: () => weight,
    uWind: () => wind,
    uFlash: () => flash,
    uFlashAt: () => flashAt,
    uCamEnu: () => camera,
    uEast: () => east,
    uNorth: () => north,
    uUp: () => up,
  };
  const clouds = new Cesium.PostProcessStage({
    name: 'atlas_sky_clouds', fragmentShader: CLOUD_PASS, textureScale: 0.5,
    sampleMode: Cesium.PostProcessStageSampleMode.LINEAR,
    uniforms: {
      ...shared, uBanks: () => banks,
      uCloudSteps: () => quality.cloud, uLightSteps: () => quality.light,
    },
  });
  const composite = new Cesium.PostProcessStage({
    name: 'atlas_sky_composite', fragmentShader: COMPOSITE_PASS,
    uniforms: {
      ...shared, uClouds: 'atlas_sky_clouds', uEarth: () => textures.uEarth,
      uFog: () => deck.fog, uDim: () => deck.dim, uPixel: () => pixel, uSite: () => ground,
    },
  });
  const stage = scene.postProcessStages.add(new Cesium.PostProcessStageComposite({
    name: 'atlas_sky', stages: [clouds, composite], inputPreviousStageTexture: false,
  })) as Cesium.PostProcessStageComposite;

  const { globe, fog } = scene;
  const stock = { sky: scene.skyAtmosphere?.show ?? true, ground: globe.showGroundAtmosphere, fog: fog.renderable };
  let drawing: boolean | undefined;
  const draw = (on: boolean) => {
    if (drawing === on) return;
    drawing = on;
    stage.enabled = on;
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = on ? false : stock.sky;
    globe.showGroundAtmosphere = on ? false : stock.ground;
    // Keep Cesium's fog for tile culling and stop only its colour.
    fog.renderable = on ? false : stock.fog;
  };
  draw(scene.mode === Cesium.SceneMode.SCENE3D);

  const stop = scene.preRender.addEventListener(() => {
    draw(scene.mode === Cesium.SceneMode.SCENE3D);
    if (!drawing) return;
    const eye = viewer.camera.positionWC;
    banks = orbitalClouds(viewer.camera.positionCartographic.height);
    const lens = viewer.camera.frustum;
    if (lens instanceof Cesium.PerspectiveFrustum && lens.fovy) {
      pixel = 2 * Math.tan(lens.fovy / 2) / Math.max(1, scene.drawingBufferHeight);
    }
    const now = performance.now();
    // A hidden tab or a stalled load must not fling the clouds along.
    const elapsed = Math.min(100, now - before) / 1000;
    before = now;
    if (!local) return;
    if (weight > 0 && now > askAgain) { askAgain = now + 500; findGround(); }
    if (!local.still) wind = (wind + deck.wind * elapsed) % 4096;
    Cesium.Cartesian3.subtract(eye, site, offset);
    camera.x = Cesium.Cartesian3.dot(offset, east) / 1000;
    camera.y = Cesium.Cartesian3.dot(offset, north) / 1000;
    camera.z = Cesium.Cartesian3.dot(offset, up) / 1000;
  });
  scene.requestRender();

  return {
    setLocal(next) {
      local = next;
      deck = cloudDeck(next?.preset ?? null);
      flash = 0;
      if (!next) { weight = 0; return; }
      Cesium.Cartesian3.fromDegrees(next.lon, next.lat, 0, undefined, site);
      const frame = Cesium.Transforms.eastNorthUpToFixedFrame(site);
      const axis = (column: number, out: Cesium.Cartesian3) => Cesium.Cartesian3.fromElements(
        frame[column * 4]!, frame[column * 4 + 1]!, frame[column * 4 + 2]!, out);
      axis(0, east); axis(1, north); axis(2, up);
      Cesium.Cartographic.fromDegrees(next.lon, next.lat, 0, place);
      ground = 0;
      findGround();
      scene.requestRender();
    },
    setWeight(next) { weight = local ? next : 0; },
    flash(strength, x, y) {
      flash = strength;
      Cesium.Cartesian3.fromElements(x, y, ground + (deck.base + deck.top) / 2, flashAt);
    },
    setSunLit(lit) { sunLit = lit ? 1 : 0; scene.requestRender(); },
    setQuality(next) { quality = STEPS[next]; },
    destroy() {
      stop();
      if (viewer.isDestroyed()) return;
      draw(false);
      // The stages reference the textures, so they go first.
      scene.postProcessStages.remove(stage);
      Object.values(textures).forEach(texture => texture.destroy());
      scene.requestRender();
    },
  };
}
