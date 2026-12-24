/// <reference types="@webgpu/types" />

let shared: Promise<GPUDevice | null> | undefined;

/** One WebGPU device for every overlay on the page. Resolves to `null` without
 * hardware WebGPU. A lost device is forgotten so the next mount can retry. */
export function gpuDevice(): Promise<GPUDevice | null> {
  shared ??= request().catch(() => null).then((device) => {
    if (device) void device.lost.then(() => { shared = undefined; });
    return device;
  });
  return shared;
}

async function request(): Promise<GPUDevice | null> {
  if (typeof navigator === 'undefined' || !navigator.gpu) return null;
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'low-power' });
  if (!adapter || adapter.info?.isFallbackAdapter) return null;
  return adapter.requestDevice();
}
