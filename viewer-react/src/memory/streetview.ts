/** Probe metadata before requesting a billed Street View Static image. */
const META = 'https://maps.googleapis.com/maps/api/streetview/metadata';
const IMAGE = 'https://maps.googleapis.com/maps/api/streetview';

export interface StreetViewShot {
  url: string;
  /** e.g. "2025-09" — when Google captured it, which is rarely the memory's date. */
  captured?: string;
}

/** The public Maps URL uses no web API key. Keep the memory's title, original
 * timestamp and account details out of the navigation, including the referrer. */
export function streetViewPanoramaUrl(lat?: number, lon?: number): string | null {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)
      || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const url = new URL('https://www.google.com/maps/@');
  url.search = new URLSearchParams({
    api: '1', map_action: 'pano', viewpoint: `${lat.toFixed(5)},${lon.toFixed(5)}`,
  }).toString();
  return url.href;
}

export type StreetViewProblem = 'none' | 'billing' | 'denied' | 'quota' | 'timeout' | 'unavailable';
export type StreetViewResult =
  | { status: 'found'; shot: StreetViewShot }
  | { status: StreetViewProblem | 'idle'; shot: null };

export const streetViewMessage: Record<StreetViewProblem, string> = {
  none: 'There’s no Street View coverage near this memory.',
  billing: 'Google Maps billing is unavailable for Atlas.',
  denied: 'Google Maps denied this preview. Check the Atlas API settings.',
  quota: 'Atlas has reached its Street View request limit.',
  timeout: 'Street View took too long to respond.',
  unavailable: 'Couldn’t load Street View. Check your connection and try again.',
};

interface Panorama { location: string; captured?: string }
type Coverage = Panorama | StreetViewProblem;
const cache = new Map<string, Panorama | 'none'>();
const inFlight = new Map<string, Promise<Coverage>>();

const apiKey = (): string | undefined => {
  const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
  const k = env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  return k ? k : undefined;
};

// The embed can use a separate website-restricted, Embed-only browser key.
// Do not start the panorama or send coordinates until a user opens the dialog.
function embedKey() {
  const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
  return env.VITE_GOOGLE_MAPS_EMBED_KEY?.trim() || apiKey();
}

export const streetViewEmbedAvailable = (): boolean => Boolean(embedKey());

export function streetViewEmbedUrl(lat?: number, lon?: number, key = embedKey(), radius: 120 | 1000 = 120): string | null {
  if (!key?.trim() || !streetViewPanoramaUrl(lat, lon) || lat == null || lon == null) return null;
  const url = new URL('https://www.google.com/maps/embed/v1/streetview');
  url.search = new URLSearchParams({
    key: key.trim(), location: `${lat.toFixed(5)},${lon.toFixed(5)}`,
    radius: String(radius), fov: '85',
  }).toString();
  return url.href;
}

export const streetViewAvailable = (): boolean => Boolean(apiKey());

/** One lookup per ~11m cell; memories at one venue share a panorama. */
const keyFor = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;

/** Never pass Google's diagnostic text (which can include project details) to
 * the UI. In particular, a denied request is not evidence of missing imagery. */
function problem(status: unknown, message: unknown, http: number): StreetViewProblem {
  if (typeof message === 'string' && /billing|payment method/i.test(message)) return 'billing';
  if (http === 429 || status === 'OVER_QUERY_LIMIT' || status === 'OVER_DAILY_LIMIT') return 'quota';
  if (http === 401 || http === 403 || status === 'REQUEST_DENIED') return 'denied';
  if (http === 408 || http === 504) return 'timeout';
  return 'unavailable';
}

async function lookup(lat: number, lon: number, key: string, signal?: AbortSignal): Promise<Coverage> {
  const id = keyFor(lat, lon);
  const cached = cache.get(id);
  if (cached) return cached;
  const pending = inFlight.get(id);
  if (pending) return pending;

  const req = (async (): Promise<Coverage> => {
    const timeout = signal ?? AbortSignal.timeout?.(8000);
    try {
      const location = `${lat},${lon}`;
      const res = await fetch(`${META}?${new URLSearchParams({ location, key })}`, {
        signal: timeout, referrerPolicy: 'strict-origin', credentials: 'omit',
      });
      // Google usually reports billing errors inside an HTTP 200 response.
      const meta = await res.json().catch(() => null);
      if (!res.ok || (meta?.status !== 'OK' && meta?.status !== 'ZERO_RESULTS')) {
        return problem(meta?.status, meta?.error_message ?? meta?.error?.message, res.status);
      }
      const panorama = meta.status === 'OK'
        ? { location, captured: typeof meta.date === 'string' ? meta.date : undefined } : 'none';
      cache.set(id, panorama);
      return panorama;
    } catch {
      return timeout?.aborted ? 'timeout' : 'unavailable';
    }
  })();

  inFlight.set(id, req);
  try { return await req; } finally { inFlight.delete(id); }
}

export async function streetViewResult(
  lat: number,
  lon: number,
  opts: { width?: number; height?: number; signal?: AbortSignal } = {},
): Promise<StreetViewResult> {
  const key = apiKey();
  if (!key || !streetViewPanoramaUrl(lat, lon)) return { status: 'idle', shot: null };
  const panorama = await lookup(lat, lon, key, opts.signal);
  if (typeof panorama === 'string') return { status: panorama, shot: null };
  // The inspector and VR plate share metadata but request different aspect ratios.
  const size = (n: number) => Number.isFinite(n) ? Math.min(640, Math.max(1, Math.round(n))) : 640;
  const params = new URLSearchParams({
    size: `${size(opts.width ?? 640)}x${size(opts.height ?? 320)}`,
    location: panorama.location, fov: '80', pitch: '0', return_error_code: 'true', key,
  });
  return { status: 'found', shot: { url: `${IMAGE}?${params}`, captured: panorama.captured } };
}

export async function fetchStreetView(
  lat: number,
  lon: number,
  opts?: Parameters<typeof streetViewResult>[2],
): Promise<StreetViewShot | null> {
  return (await streetViewResult(lat, lon, opts)).shot;
}
