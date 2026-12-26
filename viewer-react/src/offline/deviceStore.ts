import { voiceDigest } from './voiceIndex';
import MapWorker from './device.worker.ts?worker&inline';
import { ensure, hash, maxPack, validId, type CatalogEntry } from './devicePack';

export const cacheName = 'ci-device-maps-v1';
const prefix = '/__ci_maps__/';
const choice = 'ci-device-selection-v1';
const url = (id: string) => prefix + id;
const shell = '/device-files/device.html';
const audioKey = prefix + 'voice-v1';
export const supported = () =>
  isSecureContext && !!navigator.serviceWorker && !!window.caches && !!window.Worker && !!window.DecompressionStream;
export function selection() {
  try {
    return localStorage.getItem(choice) ?? '';
  } catch {
    return '';
  }
}
export function select(id: string) {
  if (id) ensure(validId(id));
  localStorage.setItem(choice, id);
}
async function readLocal(path: string) {
  const result = await (await caches.open(cacheName)).match(path);
  if (!result) throw Error('Download missing');
  return result;
}
export async function deviceAudio() {
  const voice = await (await readLocal(audioKey)).blob();
  ensure((await hash(voice)) === voiceDigest);
  return voice.arrayBuffer();
}
export async function stored() {
  const cache = await caches.open(cacheName),
    rows: CatalogEntry[] = [];
  for (const key of await cache.keys()) {
    const path = new URL(key.url).pathname;
    if (!path.startsWith(prefix)) continue;
    const sha256 = path.slice(prefix.length);
    if (!validId(sha256)) continue;
    const r = await cache.match(key);
    if (r)
      rows.push({
        sha256,
        bytes: Number(r.headers.get('X-Size')),
        name: decodeURIComponent(r.headers.get('X-Name') ?? ''),
      });
  }
  return rows;
}
export async function remove(id: string) {
  ensure(validId(id));
  const cache = await caches.open(cacheName);
  await cache.delete(url(id));
  if (selection() === id) select((await stored())[0]?.sha256 ?? '');
  if (!(await stored()).length) await caches.delete(cacheName);
}

// Only explicit installation can reach the app's own static files. No arbitrary URLs.
async function get(path: string, signal: AbortSignal, max: number) {
  const r = await fetch(path, {
    mode: 'same-origin',
    redirect: 'error',
    credentials: 'same-origin',
    headers: { 'X-CI-Install': '1' },
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    signal,
  });
  ensure(r.ok && r.body && Number(r.headers.get('content-length')) <= max);
  const reader = r.body.getReader(),
    data: Uint8Array<ArrayBuffer>[] = [];
  let count = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    count += value.byteLength;
    if (count > max) {
      await reader.cancel();
      throw Error('File too large');
    }
    data.push(new Uint8Array(value));
  }
  return new Blob(data, { type: r.headers.get('content-type') ?? '' });
}
export async function catalog(signal: AbortSignal): Promise<CatalogEntry[]> {
  const rows = JSON.parse(await (await get('/device-maps/catalog.json', signal, 65536)).text());
  ensure(Array.isArray(rows) && rows.length <= 200);
  for (const e of rows)
    ensure(
      typeof e.name === 'string' &&
        e.name.length <= 80 &&
        validId(e.sha256) &&
        Number.isInteger(e.bytes) &&
        e.bytes > 12 &&
        e.bytes <= maxPack,
    );
  return rows;
}
export class DeviceRouter {
  private worker = new MapWorker();
  private seq = 0;
  private pending = new Map<number, (status: number, value: unknown) => void>();
  private closed = false;
  constructor() {
    this.worker.onmessage = ({ data }) => this.pending.get(data.id)?.(data.status, data.result);
    this.worker.onerror = () => this.close();
  }
  close() {
    this.closed = true;
    this.worker.terminate();
    for (const cb of this.pending.values()) cb(503, null);
  }
  private send(body: object, signal: AbortSignal) {
    return new Promise<unknown>((resolve, reject) => {
      if (this.closed || signal.aborted) return reject(Error('Cancelled'));
      const id = ++this.seq;
      const abort = () => this.pending.get(id)?.(499, null);
      const timer = window.setTimeout(() => this.close(), 30000);
      this.pending.set(id, (status, value) => {
        this.pending.delete(id);
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (status === 200) resolve(value);
        else reject(Error(String(status)));
      });
      signal.addEventListener('abort', abort, { once: true });
      this.worker.postMessage({ id, body });
    });
  }
  async load(sha256: string, signal: AbortSignal, blob?: Blob) {
    ensure(validId(sha256));
    blob ??= await (await readLocal(url(sha256))).blob();
    return (await this.send({ op: 'load', blob, sha256 }, signal)) as { name: string; version: string };
  }
  async call(body: object, signal: AbortSignal) {
    const value = await this.send(body, signal);
    return value instanceof Blob ? new Response(value) : Response.json(value);
  }
}

async function saveShell(cache: Cache, signal: AbortSignal) {
  const registration = await navigator.serviceWorker.getRegistration('/');
  ensure(registration?.active && navigator.serviceWorker.controller);
  const files: Record<string, string> = JSON.parse(await (await get('/device-files/files.json', signal, 32768)).text());
  ensure(validId(files[shell]) && Object.keys(files).length < 40);
  let entry: Response | undefined,
    hasStyles = false,
    hasAudio = false,
    hasScript = false;
  for (const [path, digest] of Object.entries(files)) {
    ensure(path === shell || /^\/device-files\/assets\/[\w.-]+\.(js|css|wav)$/.test(path));
    const blob = await get(path, signal, 8388608);
    ensure((await hash(blob)) === digest);
    const mime = path.endsWith('.js')
      ? 'application/javascript'
      : path.endsWith('.css')
        ? 'text/css'
        : path.endsWith('.wav')
          ? 'audio/wav'
          : 'text/html';
    const r = new Response(blob, {
      headers: { 'Content-Type': mime, 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' },
    });
    if (path.endsWith('.js')) hasScript = true;
    if (path.endsWith('.css')) hasStyles = true;
    if (path.endsWith('.wav')) {
      ensure(digest === voiceDigest);
      hasAudio = true;
      await cache.put(audioKey, r);
      continue;
    }
    if (path === shell) entry = r;
    else await cache.put(path, r);
  }
  ensure(entry && hasAudio && hasStyles && hasScript && !signal.aborted);
  await cache.put(shell, entry);
}

// Validate a candidate before publishing it. A failed update leaves the previous
// region selected. Only public pack data and the small navigation shell persist.
export async function install(meta: CatalogEntry, signal: AbortSignal, progress: (s: string) => void, file?: File) {
  ensure(validId(meta.sha256) && meta.bytes <= maxPack && meta.bytes > 12 && supported());
  const estimate = await navigator.storage?.estimate?.();
  if (estimate?.quota && estimate.usage !== undefined && estimate.quota - estimate.usage < meta.bytes + 3500000)
    throw Error('space');
  progress('Preparing offline directions…');
  const blob = file ?? (await get('/device-maps/' + meta.sha256 + '.cimap', signal, meta.bytes));
  ensure(blob.size === meta.bytes);
  const worker = new DeviceRouter();
  try {
    progress('Checking roads and map data…');
    const { name } = await worker.load(meta.sha256, signal, blob);
    ensure(file || name === meta.name);
    const cache = await caches.open(cacheName);
    progress('Saving directions and voice…');
    await saveShell(cache, signal);
    ensure(!signal.aborted);
    await cache.put(
      url(meta.sha256),
      new Response(blob, { headers: { 'X-Name': encodeURIComponent(name), 'X-Size': String(blob.size) } }),
    );
    if (signal.aborted) return;
    select(meta.sha256);
    void navigator.storage?.persist?.().catch(() => false);
    return name;
  } finally {
    worker.close();
  }
}
