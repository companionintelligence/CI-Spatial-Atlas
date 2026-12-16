/**
 * Street View imagery for a memory's place.
 *
 * This is the "real preview" a located memory was missing. A personal archive's
 * events are overwhelmingly calendar entries with no photo of their own, so the
 * inspector had nothing to show and used to paint an invented gradient. Street
 * View gives the actual venue — the theatre you went to fifty times, as it
 * looks from the street.
 *
 * Metadata is checked before requesting a picture. The Static API bills per
 * image and returns a grey "no imagery here" placeholder rather than an error
 * when a location has no panorama, so asking first is both cheaper and the only
 * way to avoid showing that placeholder as though it were the place. Metadata
 * requests are free and documented as such.
 */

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

interface Panorama { location: string; captured?: string }
const cache = new Map<string, Panorama | null>();
const inFlight = new Map<string, Promise<Panorama | null>>();

const apiKey = (): string | undefined => {
  const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
  const k = env.VITE_GOOGLE_MAPS_API_KEY?.trim();
  return k ? k : undefined;
};

export const streetViewAvailable = (): boolean => Boolean(apiKey());

/** One lookup per ~11m cell; memories at one venue share a panorama. */
const keyFor = (lat: number, lon: number) => `${lat.toFixed(4)},${lon.toFixed(4)}`;

async function lookup(lat: number, lon: number, key: string, signal?: AbortSignal): Promise<Panorama | null> {
  const id = keyFor(lat, lon);
  if (cache.has(id)) return cache.get(id) ?? null;
  const pending = inFlight.get(id);
  if (pending) return pending;

  const req = (async (): Promise<Panorama | null> => {
    try {
      const location = `${lat},${lon}`;
      const res = await fetch(`${META}?${new URLSearchParams({ location, key })}`, {
        signal: signal ?? AbortSignal.timeout?.(8000), referrerPolicy: 'strict-origin',
      });
      if (!res.ok) return null;
      const meta = (await res.json()) as { status?: string; date?: string };
      // Cache confirmed coverage gaps. A timeout or service failure can recover.
      if (meta.status !== 'OK' && meta.status !== 'ZERO_RESULTS') return null;
      const panorama = meta.status === 'OK'
        ? { location, captured: typeof meta.date === 'string' ? meta.date : undefined } : null;
      cache.set(id, panorama);
      return panorama;
    } catch {
      return null;
    }
  })();

  inFlight.set(id, req);
  try { return await req; } finally { inFlight.delete(id); }
}

export async function fetchStreetView(
  lat: number,
  lon: number,
  opts: { width?: number; height?: number; signal?: AbortSignal } = {},
): Promise<StreetViewShot | null> {
  const key = apiKey();
  if (!key || !streetViewPanoramaUrl(lat, lon)) return null;
  const panorama = await lookup(lat, lon, key, opts.signal);
  if (!panorama) return null;
  // The inspector and VR plate share metadata but request different aspect ratios.
  const size = (n: number) => Number.isFinite(n) ? Math.min(640, Math.max(1, Math.round(n))) : 640;
  const params = new URLSearchParams({
    size: `${size(opts.width ?? 640)}x${size(opts.height ?? 320)}`,
    location: panorama.location, fov: '80', pitch: '0', return_error_code: 'true', key,
  });
  return { url: `${IMAGE}?${params}`, captured: panorama.captured };
}
