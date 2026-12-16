/// <reference types="@webgpu/types" />
import { Cartesian3, Transforms, JulianDate, Matrix3, PerspectiveFrustum,
  SceneMode, Simon1994PlanetaryPositions, type Viewer } from 'cesium';

// Angular distance to the WGS84 limb, evaluated in scaled Earth radii. A
// transparent second pass leaves terrain, clouds and attribution in WebGL.
// Only sky rays and a very thin band at the horizon receive any extra light.
const shader = /* wgsl */ `
struct Frame {
  origin: vec4f,
  ahead: vec4f,
  side: vec4f,
  up: vec4f,
  sun: vec4f,
}
@group(0) @binding(0) var<uniform> frame: Frame;
struct Vertex { @builtin(position) pos: vec4f, @location(0) xy: vec2f };
@vertex fn vs(@builtin(vertex_index) index: u32) -> Vertex {
  let p = array<vec2f,3>(vec2f(-1,-1), vec2f(3,-1), vec2f(-1,3))[index];
  return Vertex(vec4f(p,0,1), p);
}
@fragment fn fs(v: Vertex) -> @location(0) vec4f {
  let ray = normalize(frame.ahead.xyz + v.xy.x * frame.side.xyz + v.xy.y * frame.up.xyz);
  let ellipsoid = vec3f(1, 1, 1.00336409);
  let origin = frame.origin.xyz * ellipsoid;
  let d = normalize(ray * ellipsoid);
  let t = -dot(d, origin);
  let tangent = origin + d * t;
  let h = length(tangent) - 1.0;
  let exposure = frame.sun.w;
  if (h < -0.12 || t <= 0.0 || exposure < 0.01) { return vec4f(0); }
  let mu = dot(normalize(tangent), frame.sun.xyz);
  let twilight = 1.0 - smoothstep(0.0, 0.24, abs(mu + 0.03));
  let daylight = smoothstep(-0.22,0.45,mu);
  let edge = exp(-max(h,0.0) * 66.0) * smoothstep(-0.10,0.0,h);
  let scatter = exp(-abs(h) * 22.0) * smoothstep(-0.09,0.0,h);
  let horizon = mix(vec3f(0.11,0.35,0.88),vec3f(0.50,0.84,1.0),daylight);
  let sky = mix(horizon,vec3f(1.0,0.51,0.22),twilight * 0.85);
  let alpha = (0.10 + daylight * 0.30 + twilight * 0.31) * (edge + 0.37 * scatter);
  let angle = 1.0 - clamp(dot(frame.sun.xyz, ray),0.0,1.0);
  let haze = (0.22 * exp(-angle * 100.0) + 0.6 * exp(-angle * 3200.0)) * smoothstep(0.0,0.012,h);
  let light = vec3f(1.0,0.84,0.54) * haze;
  return vec4f((sky * alpha * (1.0 - haze) + light) * exposure, (alpha * (1.0 - haze) + haze) * exposure);
}`;

export function orbitalExposure(height: number) {
  return Number.isFinite(height) ? Math.min(1, Math.max(0, (height - 160000) / 700000)) : 0;
}

/** WebGPU is optional. No transfer/readback of map imagery, no second
 * animation loop, and no software GPU allocation on unsupported devices. */
export function mountOrbitalLight(viewer: Viewer, status: (enabled: boolean) => void) {
  const { scene } = viewer;
  let detach: (() => void) | undefined;
  let disposed = false;
  let device: GPUDevice | undefined;
  const canvas = document.createElement('canvas');
  canvas.className = 'atlas-orbital-light';
  canvas.setAttribute('aria-hidden', 'true');
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    detach?.();
    canvas.remove();
    device?.destroy();
  };
  const fallback = () => { if (!disposed) { dispose(); status(false); } };
  async function init() {
    if (!navigator.gpu) return fallback();
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
    if (!adapter || disposed || adapter.info?.isFallbackAdapter) return fallback();
    const gpu = await adapter.requestDevice();
    if (disposed) { gpu.destroy(); return; }
    device = gpu;
    void gpu.lost.then(fallback);
    const surface = canvas.getContext('webgpu');
    if (!surface) return fallback();
    const format = navigator.gpu.getPreferredCanvasFormat();
    surface.configure({ device: gpu, format, alphaMode: 'premultiplied' });
    const module = gpu.createShaderModule({ code: shader });
    const pipeline = await gpu.createRenderPipelineAsync({
      layout: 'auto', vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format }] },
    });
    if (disposed || viewer.isDestroyed()) return fallback();
    const data = new Float32Array(20);
    const previous = new Float32Array(20);
    const state = gpu.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const group = gpu.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: state } }] });
    const { camera } = scene;
    const sun = new Cartesian3();
    const matrix = new Matrix3();
    let lastTime: JulianDate | undefined;
    function put(offset: number, v: Cartesian3, scale = 1) {
      data[offset] = v.x * scale; data[offset + 1] = v.y * scale; data[offset + 2] = v.z * scale;
    }
    scene.canvas.after(canvas);
    const draw = () => {
      if (disposed || viewer.isDestroyed()) return;
      const lens = camera.frustum;
      const amount = orbitalExposure(camera.positionCartographic.height);
      if (scene.mode !== SceneMode.SCENE3D || !(lens instanceof PerspectiveFrustum) ||
          !amount || !scene.sun?.show || !lens.fovy) {
        previous[19] = 0;
        canvas.hidden = true;
        return;
      }
      const w = Math.max(1, scene.canvas.clientWidth), h = Math.max(1, scene.canvas.clientHeight);
      const ratio = Math.min(devicePixelRatio, 1.5, 2048 / Math.max(w,h));
      const width = Math.floor(w * ratio), height = Math.floor(h * ratio);
      if (width !== canvas.width || height !== canvas.height) {
        previous[19] = 0;
        canvas.width = Math.max(1,width); canvas.height = Math.max(1,height);
      }
      canvas.hidden = false;
      const now = viewer.clock.currentTime;
      if (!lastTime || Math.abs(JulianDate.secondsDifference(now,lastTime)) > 2) {
        lastTime = JulianDate.clone(now, lastTime);
        const fixed = Transforms.computeIcrfToFixedMatrix(now, matrix)
          ?? Transforms.computeTemeToPseudoFixedMatrix(now, matrix);
        Simon1994PlanetaryPositions.computeSunPositionInEarthInertialFrame(now, sun);
        Matrix3.multiplyByVector(fixed, sun, sun);
        Cartesian3.normalize(sun, sun);
      }
      const tangent = Math.tan(lens.fovy * .5);
      put(0, camera.positionWC, 1 / 6378137);
      put(4, camera.directionWC); put(8, camera.rightWC, tangent * (lens.aspectRatio ?? w/h));
      put(12, camera.upWC, tangent); put(16, sun); data[19] = amount;
      if (data.every((value, i) => value === previous[i])) return;
      previous.set(data);
      gpu.queue.writeBuffer(state, 0, data);
      const encoder = gpu.createCommandEncoder();
      const pass = encoder.beginRenderPass({ colorAttachments: [{
        view: surface.getCurrentTexture().createView(), clearValue: [0,0,0,0], loadOp: 'clear', storeOp: 'store',
      }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.draw(3);
      pass.end();
      gpu.queue.submit([encoder.finish()]);
    };
    detach = scene.postRender.addEventListener(() => {
      try { draw(); } catch { fallback(); }
    });
    status(true);
    scene.requestRender();
  }
  void init().catch(fallback);
  return dispose;
}
