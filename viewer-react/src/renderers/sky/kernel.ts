export interface SkyTables {
  /** 256 × 64 RGBA8, square root encoded. */
  transmittance: Uint8Array;
  /** 32 × 32 RGBA8, square root encoded and scaled by eight. */
  multiscatter: Uint8Array;
  /** size³ RG8 followed by every mip down to 1³. */
  volume: Uint8Array;
  size: number;
}

let tables: Promise<SkyTables> | undefined;

/** Bake the sky tables once per page. A failure is not cached, so turning the
 * atmosphere off and on again retries after a dropped connection. */
export function loadSkyTables(): Promise<SkyTables> {
  tables ??= bake().catch((error: unknown) => { tables = undefined; throw error; });
  return tables;
}

async function bake(): Promise<SkyTables> {
  const response = await fetch(new URL('./sky_kernel.wasm', import.meta.url));
  if (!response.ok) throw new Error(`Sky kernel returned ${response.status}`);
  const module = await response.arrayBuffer();
  const worker = new Worker(new URL('./kernel.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<SkyTables>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Sky kernel timed out')), 20_000);
      worker.onmessage = (event: MessageEvent<SkyTables>) => { clearTimeout(timer); resolve(event.data); };
      worker.onerror = (event) => { clearTimeout(timer); reject(new Error(event.message || 'Sky kernel failed')); };
      worker.postMessage({ module, size: 64 }, [module]);
    });
  } finally {
    worker.terminate();
  }
}

/** Split the packed mip chain for a texture upload. */
export function volumeLevels({ volume, size }: Pick<SkyTables, 'volume' | 'size'>): Uint8Array[] {
  const levels: Uint8Array[] = [];
  for (let n = size, at = 0; n >= 1; n = Math.floor(n / 2)) {
    const bytes = n ** 3 * 2;
    levels.push(volume.subarray(at, at + bytes));
    at += bytes;
  }
  return levels;
}
