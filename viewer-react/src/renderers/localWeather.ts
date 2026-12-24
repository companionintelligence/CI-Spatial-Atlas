import { particleField } from './precipitation.js';
import * as Cesium from 'cesium';
import { mountGpuPrecipitation } from './gpuPrecipitation.js';
import { lightning } from './lightning.js';
import type { SkyStage } from './sky/skyStage.js';
import type { HistoricalAtmospherePreset } from './historicalAtmosphere.js';

/** Local weather fades out on departure. Distances are measured to the
 * selected site, so flying sideways to another city also clears its sky. */
export function weatherWeight(distance: number, inner = 30_000, outer = 260_000): number {
  const t = Cesium.Math.clamp((outer - distance) / (outer - inner), 0, 1);
  return t * t * (3 - 2 * t);
}

/** The canvas version, for browsers without WebGPU. A light lens effect close to the ground. Hourly totals control density,
 * not exact timing or measured particle velocities. Draw only during nearby
 * rain or snow and never cover the viewer controls or intercept a gesture. */
function precipitation(viewer: Cesium.Viewer, preset: HistoricalAtmospherePreset) {
  const layer = document.createElement('canvas');
  layer.setAttribute('aria-hidden', 'true');
  layer.className = 'atlas-precipitation';
  layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
  layer.hidden = true;
  const ctx = layer.getContext('2d');
  const snow = preset.precipitation.kind === 'snow';
  viewer.cesiumWidget.container.appendChild(layer);
  let particles: ReturnType<typeof particleField> = [];
  let width = 0, height = 0, lastFrame = -Infinity, weight = 0, frame = 0;
  let mist: CanvasGradient;
  // The GPU map can sleep between changes. Animate only this transparent layer.
  const paint = (now: number) => {
    if (!ctx || !weight) return;
    frame = requestAnimationFrame(paint);
    if (document.hidden || now - lastFrame < 32) return;
    lastFrame = now;
    const w = viewer.canvas.clientWidth, h = viewer.canvas.clientHeight;
    if (!w || !h) return;
    if (w !== width || h !== height) {
      width = w;
      height = h;
      const scale = Math.min(window.devicePixelRatio || 1, 1.6, Math.sqrt(3_000_000 / (w * h)));
      layer.width = Math.round(w * scale);
      layer.height = Math.round(h * scale);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      particles = particleField(preset, w * h);
      mist = ctx.createRadialGradient(w / 2, h * 0.57, 0, w / 2, h * 0.57, Math.hypot(w, h) * 0.55);
      mist.addColorStop(0, 'rgba(180,210,225,0)');
      mist.addColorStop(1, 'rgba(180,210,225,0.22)');
    }
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = weight * (0.3 + 0.7 * preset.precipitation.intensity);
    ctx.fillStyle = mist;
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f8fcff';
    ctx.strokeStyle = '#d6ebff';
    ctx.lineCap = 'round';
    const t = now / 1000;
    const gust = t + Math.sin(t * 0.7) * 0.28;
    for (const p of particles) {
      const x = (p.x * (w + 70) + gust * p.drift) % (w + 70) - 35;
      const y = (p.y * (h + 60) + t * p.speed) % (h + 60) - 30;
      ctx.globalAlpha = weight * p.opacity;
      ctx.beginPath();
      if (snow) {
        const sway = Math.sin(t * 1.25 + p.phase);
        ctx.arc(x + 13 * sway, y, p.width * (0.85 + 0.15 * sway), 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.lineWidth = p.width;
        ctx.moveTo(x, y);
        ctx.lineTo(x + p.drift / 58, y + p.speed / 58);
        ctx.stroke();
      }
    }
  };
  return {
    destroy() { cancelAnimationFrame(frame); layer.remove(); },
    draw(next: number) {
      if (!ctx || weight === next) return;
      weight = next;
      layer.hidden = !next;
      if (!next) { cancelAnimationFrame(frame); frame = 0; }
      else if (!frame) frame = requestAnimationFrame(paint);
    },
  };
}

/** What a Cesium scene hands its objects each frame, as far as the clouds need it. */
interface Frame { commandList: { boundingVolume?: Cesium.BoundingSphere }[] }

/**
 * Cesium's clouds, with the bounds it leaves out. A device that sorts see-through things by distance,
 * as many iPhones and a few Android phones do, fails on a thing without bounds, and the whole map stops.
 */
export function boundedClouds(clouds: Cesium.CloudCollection, bounds: Cesium.BoundingSphere) {
  const drawn = clouds as unknown as { update(frame: Frame): void };
  return {
    update(frame: Frame) {
      const first = frame.commandList.length;
      drawn.update(frame);
      for (const command of frame.commandList.slice(first)) command.boundingVolume = bounds;
    },
    isDestroyed: () => clouds.isDestroyed(),
    destroy: () => clouds.destroy(),
  };
}

export function mountLocalWeather(
  viewer: Cesium.Viewer, preset: HistoricalAtmospherePreset, lat: number, lon: number,
  reducedMotion: boolean, sunLighting: boolean, stage: SkyStage | null = null,
): () => void {
  const { scene } = viewer;
  const { skyAtmosphere: sky, globe } = scene;
  const stock = {
    brightness: sky?.brightnessShift ?? 0, saturation: sky?.saturationShift ?? 0,
    light: scene.light, scattering: globe.atmosphereLightIntensity,
  };
  const light = new Cesium.SunLight();
  const target = Cesium.Cartesian3.fromDegrees(lon, lat);
  const enu = Cesium.Transforms.eastNorthUpToFixedFrame(target);
  // Billboards stand in for the marched clouds where the sky pass cannot run.
  const clouds = !stage && preset.cloudCover > 0.15 ? new Cesium.CloudCollection({ noiseDetail: 8, show: false }) : null;
  let cloudLayer: ReturnType<typeof boundedClouds> | undefined;
  if (clouds) {
    const positions: Cesium.Cartesian3[] = [];
    // Deterministic golden-angle spacing leaves the stop itself visible.
    // Local tangent-plane coordinates also work at the poles.
    const count = Math.round(43 * preset.cloudCover);
    for (let i = 0; i < count; i++) {
      const angle = i * 2.399963229728653;
      const radius = 2_400 + 32_000 * Math.sqrt((i + 0.5) / count) * (0.79 + 0.21 * Math.sin(i * 127));
      const offset = new Cesium.Cartesian3(
        Math.cos(angle) * radius, Math.sin(angle) * radius, 1_800 + (i % 4) * 500);
      const width = 5_000 + (i % 5) * 1_700, height = 2_200 + (i % 4) * 900;
      positions.push(Cesium.Matrix4.multiplyByPoint(enu, offset, offset));
      clouds.add({
        position: offset,
        scale: new Cesium.Cartesian2(width, height),
        // Not meters: how much of Cesium's cloud pattern one cloud shows. Meters drew ellipses full of fine lines.
        maximumSize: new Cesium.Cartesian3(width / 250, height / 250, height / 250),
        color: Cesium.Color.WHITE.withAlpha(0.7),
        slice: 0.25 + (i % 5) * 0.08,
      });
    }
    const bounds = Cesium.BoundingSphere.fromPoints(positions);
    // Half of the widest cloud, and a little more.
    bounds.radius += 6_500;
    cloudLayer = scene.primitives.add(boundedClouds(clouds, bounds));
  }
  let particles: { draw(weight: number): void; destroy(): void } | null = null;
  let disposed = false;
  if (!reducedMotion && preset.precipitation.intensity > 0) {
    void mountGpuPrecipitation(viewer, preset, enu).catch(() => null).then((layer) => {
      if (disposed || viewer.isDestroyed()) { layer?.destroy(); return; }
      particles = layer ?? precipitation(viewer, preset);
      scene.requestRender();
    });
  }
  stage?.setLocal({ preset, lat, lon, still: reducedMotion });
  const storm = stage && preset.thunder && !reducedMotion ? lightning() : null;
  let lastWeight = -1;
  const remove = scene.preRender.addEventListener(() => {
    const distance = Cesium.Cartesian3.distance(viewer.camera.positionWC, target);
    const weight = weatherWeight(distance);
    // A normal story arrival sits 12–18 km above its site. Retain a light
    // trace of the weather there and fade it before the regional overview.
    particles?.draw(weatherWeight(distance, 2_000, 34_000));
    if (storm && stage && weight > 0) {
      const bolt = storm(performance.now());
      stage.flash(bolt.strength, bolt.east, bolt.north);
    }
    if (weight === lastWeight) return;
    lastWeight = weight;
    stage?.setWeight(weight);
    if (clouds) {
      clouds.show = weight > 0;
      for (let i = 0; i < clouds.length && weight > 0; i++) {
        const cloud = clouds.get(i);
        const opacity = weight * (0.6 + (i % 4) * 0.07);
        if (Math.abs(cloud.color.alpha - opacity) > 0.025) {
          cloud.color = Cesium.Color.WHITE.withAlpha(opacity);
        }
      }
    }
    if (sky) {
      sky.brightnessShift = stock.brightness + weight * preset.sky.brightnessShift;
      sky.saturationShift = stock.saturation + weight * preset.sky.saturationShift;
    }
    const factor = Cesium.Math.lerp(1, preset.sunlightMultiplier, weight);
    globe.atmosphereLightIntensity = stock.scattering * factor * Cesium.Math.lerp(1, preset.haze, weight);
    light.intensity = 2 * factor;
    scene.light = sunLighting && weight > 0 ? light : stock.light;
  });
  scene.requestRender();
  return () => {
    disposed = true;
    remove();
    particles?.destroy();
    stage?.setLocal(null);
    if (viewer.isDestroyed()) return;
    if (cloudLayer) scene.primitives.remove(cloudLayer);
    if (sky) { sky.brightnessShift = stock.brightness; sky.saturationShift = stock.saturation; }
    globe.atmosphereLightIntensity = stock.scattering;
    scene.light = stock.light;
    scene.requestRender();
  };
}
