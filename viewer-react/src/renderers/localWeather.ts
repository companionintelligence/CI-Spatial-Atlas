import * as Cesium from 'cesium';
import type { HistoricalAtmospherePreset } from './historicalAtmosphere.js';

/** Local weather fades out on departure. Distances are measured to the
 * selected site, so flying sideways to another city also clears its sky. */
export function weatherWeight(distance: number, inner = 30_000, outer = 260_000): number {
  const t = Cesium.Math.clamp((outer - distance) / (outer - inner), 0, 1);
  return t * t * (3 - 2 * t);
}

/** A light lens effect close to the ground. Hourly totals control density,
 * not exact timing or measured particle velocities. Draw only during nearby
 * rain or snow and never cover the viewer controls or intercept a gesture. */
function precipitation(viewer: Cesium.Viewer, preset: HistoricalAtmospherePreset) {
  const layer = document.createElement('canvas');
  layer.setAttribute('aria-hidden', 'true');
  layer.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
  const ctx = layer.getContext('2d');
  const snow = preset.precipitation.kind === 'snow';
  const wind = Math.min(1, (preset.windSpeedKmh ?? 0) / 50);
  const count = Math.round(75 + 220 * preset.precipitation.intensity);
  let lastFrame = -Infinity;
  viewer.cesiumWidget.container.appendChild(layer);
  return {
    destroy: () => layer.remove(),
    draw(weight: number) {
      if (!ctx) return;
      layer.hidden = weight <= 0;
      const now = performance.now();
      if (layer.hidden || now - lastFrame < 1000 / 24) return;
      lastFrame = now;
      const width = viewer.canvas.clientWidth, height = viewer.canvas.clientHeight;
      if (width === 0 || height === 0) return;
      if (width !== layer.width) layer.width = width;
      if (height !== layer.height) layer.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.strokeStyle = snow ? '#f8fcff' : '#d1e3f8';
      ctx.lineCap = 'round';
      for (let i = 0; i < count; i++) {
        const depth = (i * 0.381966) % 1;
        const elapsed = now * (0.5 + depth);
        const y = (i * 173.71 + elapsed * (snow ? 0.065 : 0.65)) % (height + 16) - 8;
        const drift = snow ? 10 * Math.sin(i + elapsed * 0.001) : 0;
        const x = (i * 87.73 + elapsed * 0.08 * wind) % width + drift;
        ctx.globalAlpha = weight * (snow ? 0.65 : 0.34) * (0.35 + depth * 0.65);
        ctx.lineWidth = snow ? 1.5 + depth * 2 : 0.65 + depth;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + (snow ? 0 : wind * 1.5), y + (snow ? 0.2 : 6 + depth * 7));
        ctx.stroke();
      }
    },
  };
}

export function mountLocalWeather(
  viewer: Cesium.Viewer, preset: HistoricalAtmospherePreset, lat: number, lon: number,
  reducedMotion: boolean, sunLighting: boolean,
): () => void {
  const { scene } = viewer;
  const { skyAtmosphere: sky, fog, globe } = scene;
  const stock = {
    brightness: sky?.brightnessShift ?? 0, saturation: sky?.saturationShift ?? 0,
    density: fog.visualDensityScalar, minimum: fog.minimumBrightness,
    light: scene.light, scattering: globe.atmosphereLightIntensity,
  };
  const light = new Cesium.SunLight();
  const target = Cesium.Cartesian3.fromDegrees(lon, lat);
  const enu = Cesium.Transforms.eastNorthUpToFixedFrame(target);
  const clouds = preset.cloudCover > 0.15
    ? scene.primitives.add(new Cesium.CloudCollection({ noiseDetail: 8, show: false })) : null;
  if (clouds) {
    // Deterministic golden-angle spacing leaves the stop itself visible.
    // Local tangent-plane coordinates also work at the poles.
    const count = Math.round(26 * preset.cloudCover);
    for (let i = 0; i < count; i++) {
      const angle = i * 2.399963229728653;
      const radius = 3_000 + 32_000 * Math.sqrt((i + 0.5) / count);
      const offset = new Cesium.Cartesian3(
        Math.cos(angle) * radius, Math.sin(angle) * radius, 1_800 + (i % 4) * 500);
      const width = 4_800 + (i % 4) * 850, height = 1_400 + (i % 3) * 420;
      clouds.add({
        position: Cesium.Matrix4.multiplyByPoint(enu, offset, offset),
        scale: new Cesium.Cartesian2(width, height),
        maximumSize: new Cesium.Cartesian3(width, height, height),
        color: Cesium.Color.WHITE.withAlpha(0.49),
        slice: 0.25 + (i % 5) * 0.08,
      });
    }
  }
  const particles = !reducedMotion && preset.precipitation.intensity > 0
    ? precipitation(viewer, preset) : null;
  let lastWeight = -1;
  const remove = scene.preRender.addEventListener(() => {
    const distance = Cesium.Cartesian3.distance(viewer.camera.positionWC, target);
    const weight = weatherWeight(distance);
    // A normal story arrival sits 12–18 km above its site. Retain a light
    // trace of the weather there and fade it before the regional overview.
    particles?.draw(weatherWeight(distance, 2_000, 34_000));
    if (weight === lastWeight) return;
    lastWeight = weight;
    if (clouds) clouds.show = weight > 0;
    if (sky) {
      sky.brightnessShift = stock.brightness + weight * preset.sky.brightnessShift;
      sky.saturationShift = stock.saturation + weight * preset.sky.saturationShift;
    }
    fog.visualDensityScalar = stock.density * Cesium.Math.lerp(1, preset.fog.visualDensityMultiplier, weight);
    fog.minimumBrightness = Cesium.Math.lerp(stock.minimum, preset.fog.minimumBrightness, weight);
    const factor = Cesium.Math.lerp(1, preset.sunlightMultiplier, weight);
    globe.atmosphereLightIntensity = stock.scattering * factor;
    light.intensity = 2 * factor;
    scene.light = sunLighting && weight > 0 ? light : stock.light;
  });
  scene.requestRender();
  return () => {
    remove();
    particles?.destroy();
    if (viewer.isDestroyed()) return;
    if (clouds) scene.primitives.remove(clouds);
    if (sky) { sky.brightnessShift = stock.brightness; sky.saturationShift = stock.saturation; }
    fog.visualDensityScalar = stock.density;
    fog.minimumBrightness = stock.minimum;
    globe.atmosphereLightIntensity = stock.scattering;
    scene.light = stock.light;
    scene.requestRender();
  };
}
