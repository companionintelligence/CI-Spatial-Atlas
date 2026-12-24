/** Runs the Rust sky kernel (viewer-react/wasm) once, off the main thread. */
interface Kernel {
  memory: WebAssembly.Memory;
  cloud_volume_bytes(size: number): number;
  bake_cloud_volume(size: number, seed: number): number;
  bake_transmittance(width: number, height: number): number;
  bake_multiscatter(size: number): number;
}

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<{ module: ArrayBuffer; size: number }>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
};

scope.onmessage = (event) => { void run(event).catch(error => setTimeout(() => { throw error; })); };

// Rethrown from a timer above, a rejection reaches the page as worker.onerror.
async function run({ data: { module, size } }: MessageEvent<{ module: ArrayBuffer; size: number }>) {
  const { instance } = await WebAssembly.instantiate(module, {});
  const kernel = instance.exports as unknown as Kernel;
  // A later bake can grow the memory and detach earlier views, so copy each.
  const copy = (at: number, bytes: number) => new Uint8Array(kernel.memory.buffer, at, bytes).slice();
  const transmittance = copy(kernel.bake_transmittance(256, 64), 256 * 64 * 4);
  const multiscatter = copy(kernel.bake_multiscatter(32), 32 * 32 * 4);
  const volume = copy(kernel.bake_cloud_volume(size, 137), kernel.cloud_volume_bytes(size));
  scope.postMessage({ transmittance, multiscatter, volume, size },
    [transmittance.buffer, multiscatter.buffer, volume.buffer]);
}
