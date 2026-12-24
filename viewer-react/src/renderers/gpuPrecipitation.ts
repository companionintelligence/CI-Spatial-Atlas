/// <reference types="@webgpu/types" />
import * as Cesium from 'cesium';
import { gpuDevice } from './gpuDevice.js';
import type { HistoricalAtmospherePreset } from './historicalAtmosphere.js';

/** Three nested boxes around the camera, in metres. Drops wrap inside their
 * box, so a fixed pool fills any view with near, middle and far weather. */
const SHELLS = [7, 22, 64] as const;
const FLOATS = 28;

/**
 * Positions come from the instance index and the clock alone. There is no
 * particle buffer to simulate or upload: one 112-byte uniform per frame.
 */
const shader = /* wgsl */ `
struct Frame {
  side: vec4f,    // camera right in east-north-up, w = tan(half width)
  up: vec4f,      // w = tan(half height)
  ahead: vec4f,   // w = weight
  drift: vec4f,   // camera travel in metres, w = seconds
  fall: vec4f,    // metres per second, w = 1 for snow
  tint: vec4f,    // light on the particle, w = pixels per unit height
  shell: vec4f,   // box sizes, w = particles per box
}
@group(0) @binding(0) var<uniform> f: Frame;
struct Out {
  @builtin(position) pos: vec4f,
  @location(0) at: vec2f,
  @location(1) alpha: f32,
}
fn hash(n: u32) -> vec4f {
  var v = vec4u(n, n ^ 0x9e3779b9u, n * 0x85ebca6bu, n + 0xc2b2ae35u) * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v ^= v >> vec4u(16u);
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return vec4f(v >> vec4u(8u)) / 16777216.0;
}
fn view(p: vec3f) -> vec3f { return vec3f(dot(p, f.side.xyz), dot(p, f.up.xyz), dot(p, f.ahead.xyz)); }

@vertex fn vs(@builtin(vertex_index) corner: u32, @builtin(instance_index) index: u32) -> Out {
  var out: Out;
  out.pos = vec4f(0.0, 0.0, 2.0, 1.0);
  let h = hash(index);
  let ring = u32(f32(index) / f.shell.w);
  let box = f.shell[min(ring, 2u)];
  let snow = f.fall.w > 0.5;
  let speed = 0.75 + 0.5 * h.w;
  var p = h.xyz * box + f.fall.xyz * speed * f.drift.w - f.drift.xyz;
  if (snow) {
    let phase = h.w * 6.283 + f.drift.w * (0.8 + h.x);
    p += vec3f(sin(phase), cos(phase * 0.8), 0.0) * 0.28;
  }
  p = p - floor(p / box) * box - box * 0.5;
  let r = length(p);
  let inner = select(0.9, box * 0.14, ring > 0u);
  let fade = smoothstep(inner, inner * 1.7, r) * (1.0 - smoothstep(box * 0.34, box * 0.5, r));
  let a = view(p);
  if (fade <= 0.0 || a.z < 0.3) { return out; }
  let q = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(1, 1), vec2f(1, 1), vec2f(-1, 1), vec2f(-1, -1))[corner];
  let lens = vec2f(f.side.w, f.up.w);
  let head = a.xy / (a.z * lens);
  let pixel = 2.0 / f.tint.w;               // one pixel in clip height
  let ratio = f.up.w / f.side.w;
  var alpha = fade;
  var clip = head;
  if (snow) {
    let size = max(0.0085 * (0.5 + h.y) / (a.z * f.up.w), pixel * 1.1);
    alpha *= min(1.0, 0.03 / (a.z * f.up.w) / size) * 0.7 + 0.22;
    clip += q * size * vec2f(ratio, 1.0);
  } else {
    // A shutter of a thirtieth of a second turns each drop into a streak.
    let b = view(p - f.fall.xyz * speed * 0.028);
    let tail = b.xy / (max(b.z, 0.2) * lens);
    let line = (tail - head) * vec2f(1.0 / ratio, 1.0);
    let along = line / max(length(line), 1e-5);
    let wide = 0.0016 / (a.z * f.up.w);
    let width = max(wide, pixel * 0.7);
    alpha *= 0.62 * min(1.0, wide / width + 0.38);
    clip = mix(head, tail, q.y * 0.5 + 0.5) + vec2f(-along.y, along.x) * vec2f(ratio, 1.0) * q.x * width;
  }
  out.pos = vec4f(clip, 0.0, 1.0);
  out.at = q;
  out.alpha = alpha * f.ahead.w;
  return out;
}
@fragment fn fs(v: Out) -> @location(0) vec4f {
  let snow = f.fall.w > 0.5;
  let soft = select((1.0 - v.at.x * v.at.x) * (1.0 - 0.7 * abs(v.at.y)), 1.0 - smoothstep(0.35, 1.0, length(v.at)), snow);
  let a = soft * v.alpha;
  return vec4f(f.tint.rgb * a, a);
}`;

/** Drops drawn for a report: a drizzle is sparse and a downpour is dense. */
export function dropCount(intensity: number, pixels: number): number {
  if (!(intensity > 0) || !(pixels > 0)) return 0;
  const screen = Math.min(1.4, Math.max(0.35, Math.sqrt(pixels / 1_400_000)));
  return Math.round((1_800 + 13_200 * Math.min(1, intensity) ** 0.8) * screen / 3) * 3;
}

/** Rain and snow around the camera. Resolves to `null` without WebGPU, and
 * the caller draws the lighter canvas version instead. */
export async function mountGpuPrecipitation(
  viewer: Cesium.Viewer, preset: HistoricalAtmospherePreset, frame: Cesium.Matrix4,
): Promise<{ draw(weight: number): void; destroy(): void } | null> {
  const device = await gpuDevice();
  if (!device || viewer.isDestroyed()) return null;
  const canvas = document.createElement('canvas');
  const surface = canvas.getContext('webgpu');
  if (!surface) return null;
  const format = navigator.gpu.getPreferredCanvasFormat();
  const module = device.createShaderModule({ code: shader });
  const pipeline = await device.createRenderPipelineAsync({
    layout: 'auto', vertex: { module, entryPoint: 'vs' },
    fragment: { module, entryPoint: 'fs', targets: [{ format, blend: {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
      alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
    } }] },
  });
  if (viewer.isDestroyed()) return null;
  surface.configure({ device, format, alphaMode: 'premultiplied' });
  canvas.className = 'atlas-precipitation';
  canvas.dataset.renderer = 'webgpu';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;';
  canvas.hidden = true;
  viewer.cesiumWidget.container.appendChild(canvas);

  const data = new Float32Array(FLOATS);
  const uniforms = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
    entries: [{ binding: 0, resource: { buffer: uniforms } }] });
  const snow = preset.precipitation.kind === 'snow';
  const wind = Math.min(80, Math.max(0, preset.windSpeedKmh ?? 0)) / 3.6;
  // Gusts near the ground carry snow almost as fast as the wind.
  const fall = [wind * (snow ? 0.55 : 0.4), wind * 0.18, snow ? -1.2 : -8.2] as const;
  const axis = (column: number) => new Cesium.Cartesian3(frame[column * 4], frame[column * 4 + 1], frame[column * 4 + 2]);
  const axes = [axis(0), axis(1), axis(2)] as const;
  const travel = [0, 0, 0];
  const eye = Cesium.Cartesian3.clone(viewer.camera.positionWC);
  const moved = new Cesium.Cartesian3();
  const sun = new Cesium.Cartesian3();
  const spin = new Cesium.Matrix3();
  let litAt = -Infinity;
  let weight = 0, handle = 0, last = 0, width = 0, height = 0, lost = false;
  void device.lost.then(() => { lost = true; canvas.hidden = true; cancelAnimationFrame(handle); });

  const put = (at: number, v: Cesium.Cartesian3, w: number) => {
    axes.forEach((a, i) => { data[at + i] = Cesium.Cartesian3.dot(v, a); });
    data[at + 3] = w;
  };
  const paint = (now: number) => {
    if (!weight || lost || viewer.isDestroyed()) { handle = 0; return; }
    handle = requestAnimationFrame(paint);
    if (document.hidden || now - last < 15) return;
    last = now;
    const { camera, canvas: globe } = viewer;
    const w = globe.clientWidth, h = globe.clientHeight;
    const lens = camera.frustum;
    if (!w || !h || !(lens instanceof Cesium.PerspectiveFrustum) || !lens.fovy) return;
    if (w !== width || h !== height) {
      width = w; height = h;
      const scale = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(3_700_000 / (w * h)));
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
    }
    // Follow a walk or an orbit for parallax. A flight covers kilometres per
    // frame, where true parallax would only be noise, so cap the step.
    Cesium.Cartesian3.subtract(camera.positionWC, eye, moved);
    Cesium.Cartesian3.clone(camera.positionWC, eye);
    const step = Cesium.Cartesian3.magnitude(moved);
    if (step > 0.6) Cesium.Cartesian3.multiplyByScalar(moved, 0.6 / step, moved);
    axes.forEach((a, i) => { travel[i] = (travel[i]! + Cesium.Cartesian3.dot(moved, a)) % (SHELLS[0] * SHELLS[1] * SHELLS[2]); });
    const tangent = Math.tan(lens.fovy / 2);
    put(0, camera.rightWC, tangent * w / h);
    put(4, camera.upWC, tangent);
    put(8, camera.directionWC, weight);
    data.set(travel, 12);
    data[15] = now / 1000 % 3600;
    data.set(fall, 16);
    data[19] = snow ? 1 : 0;
    if (now - litAt > 250) {
      litAt = now;
      Cesium.Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(viewer.clock.currentTime, sun);
      const fixed = Cesium.Transforms.computeTemeToPseudoFixedMatrix(viewer.clock.currentTime, spin);
      if (fixed) Cesium.Matrix3.multiplyByVector(fixed, sun, sun);
      const day = Cesium.Math.clamp((Cesium.Cartesian3.dot(Cesium.Cartesian3.normalize(sun, sun), axes[2]) + 0.12) / 0.35, 0, 1);
      const light = 0.3 + 0.62 * day;
      data[20] = light * 0.93; data[21] = light * 0.97; data[22] = light * 1.04;
    }
    data[23] = canvas.height;
    const count = dropCount(preset.precipitation.intensity, w * h);
    data.set(SHELLS, 24);
    data[27] = count / 3;
    device.queue.writeBuffer(uniforms, 0, data);
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginRenderPass({ colorAttachments: [{
      view: surface.getCurrentTexture().createView(), clearValue: [0, 0, 0, 0], loadOp: 'clear', storeOp: 'store',
    }] });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, group);
    pass.draw(6, count);
    pass.end();
    device.queue.submit([encoder.finish()]);
  };
  return {
    draw(next) {
      if (weight === next || lost) return;
      weight = next;
      canvas.hidden = !next;
      if (next && !handle) handle = requestAnimationFrame(paint);
    },
    destroy() {
      weight = 0;
      cancelAnimationFrame(handle);
      canvas.remove();
      uniforms.destroy();
    },
  };
}
