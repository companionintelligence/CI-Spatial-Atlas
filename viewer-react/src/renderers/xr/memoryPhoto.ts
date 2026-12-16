import { mediaThumb, type AtlasMemory } from '../../model/atlasModel.js';
import { isInlinePhoto, safeMediaUrl } from '../../ui/safeUrl.js';

/** One eligible still, requested only for a visible, selected pin. Never
 * derive a third-party thumbnail URL from a private media URL or a location. */
export function photoSource(memory: AtlasMemory, origin: string): string | null {
  const thumb = mediaThumb(memory);
  if (thumb && isInlinePhoto(thumb)) return thumb;
  const src = safeMediaUrl(thumb);
  if (!src) return null;
  try {
    const url = new URL(src, origin);
    if (url.username || url.password) return null;
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.origin === origin)) return null;
    return url.href;
  } catch {
    return null;
  }
}

const MAX_BYTES = 8 * 1024 * 1024;

/** An unreadable, expired, blocked or oversized image leaves the existing
 * text card in place. The CPU bitmap lives only until the canvas copies it. */
export async function paintPhoto(
  src: string, signal: AbortSignal, paint: (image: ImageBitmap) => void,
): Promise<void> {
  let image: ImageBitmap | undefined;
  try {
    const response = await fetch(src, {
      signal, credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors', cache: 'no-store',
    });
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !/^image\/(jpeg|png|webp|avif|gif)$/i.test(type)
      || Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body?.cancel();
      return;
    }
    const blob = await response.blob();
    if (signal.aborted || !blob.size || blob.size > MAX_BYTES) return;
    image = await createImageBitmap(blob, { resizeWidth: 560, resizeQuality: 'high' });
    if (!signal.aborted && image.width && image.height) paint(image);
  } catch {
    // CORS and decode failures are expected for imported memories. Avoid
    // logging private or signed URLs, and never retry with credentials.
  } finally {
    image?.close();
  }
}
