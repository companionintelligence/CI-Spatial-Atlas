import { newMediaUrl } from '../../memory/freshMedia.js';
import { mediaFull, mediaThumb, type AtlasMemory } from '../../model/atlasModel.js';
import { photoCredit } from '../../ui/photoCredits.js';
import { isInlinePhoto, safeMediaUrl } from '../../ui/safeUrl.js';

/** One eligible still, requested only for a visible, selected pin. Never
 * derive a third-party thumbnail URL from a private media URL or a location. */
export function photoSource(memory: AtlasMemory, origin: string): string | null {
  return readableStill(mediaThumb(memory), origin);
}

/** What the license of a sample photo asks for wherever the photo is shown. A person's own photo has none. */
export function photoLine(memory: AtlasMemory): string | undefined {
  const credit = photoCredit(mediaThumb(memory));
  // The name of a license stays on one line.
  return credit && `Photo: ${credit.author}, ${credit.licence.replaceAll(' ', '\u00a0')}`;
}

function readableStill(raw: string | undefined, origin: string): string | null {
  if (raw && isInlinePhoto(raw)) return raw;
  const src = safeMediaUrl(raw);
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

// The server can stream a photo without a Content-Length, or gzip it. Enforce
// the same budget before handing any bytes to the headset's image decoder.
async function readStill(response: Response, type: string, signal: AbortSignal) {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: BlobPart[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return new Blob(chunks, { type });
    size += value.byteLength;
    if (signal.aborted || size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value.slice());
  }
}

/** An unreadable, blocked or oversized image leaves the existing text card in
 * place. A Memory's link lasts five minutes, so one that has run out is renewed
 * once. The CPU bitmap lives only until the canvas copies it. */
export async function paintPhoto(
  src: string, signal: AbortSignal, paint: (image: ImageBitmap) => void,
  redirect?: 'error',
): Promise<void> {
  let image: ImageBitmap | undefined;
  try {
    const get = (url: string) => fetch(url, {
      signal, ...(redirect && { redirect }), credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors', cache: 'no-store',
    });
    // The refusal of an expired link carries no CORS header, so a page only sees a request that failed.
    let response = await get(src).catch(() => null);
    if (!response || response.status === 401 || response.status === 403) {
      const renewed = signal.aborted ? null : await newMediaUrl(src);
      if (renewed && !signal.aborted) response = await get(renewed);
    }
    if (!response) return;
    const type = response.headers.get('content-type')?.split(';')[0]?.trim() ?? '';
    if (!response.ok || !/^image\/(jpeg|png|webp|avif|gif)$/i.test(type)
      || Number(response.headers.get('content-length')) > MAX_BYTES) {
      await response.body?.cancel();
      return;
    }
    const blob = await readStill(response, type, signal);
    if (signal.aborted || !blob?.size) return;
    image = await createImageBitmap(blob, { resizeWidth: 880, resizeQuality: 'high' });
    if (!signal.aborted && image.width && image.height) paint(image);
  } catch {
    // CORS and decode failures are expected for imported memories. Avoid
    // logging private or signed URLs, and never retry with credentials.
  } finally {
    image?.close();
  }
}

/** A selected still may have a tiny preview. Draw it immediately, then
 * sharpen it from the supplied original when both are on the same host.
 * A failed or oversized second request leaves the preview in place. */
export async function paintVisitPhoto(
  memory: AtlasMemory, origin: string, signal: AbortSignal, paint: (image: ImageBitmap) => void,
) {
  const preview = photoSource(memory, origin);
  if (!preview || signal.aborted) return;
  await paintPhoto(preview, signal, paint);
  if (signal.aborted || memory.media?.kind !== 'image' || isInlinePhoto(preview)) return;
  const original = readableStill(mediaFull(memory), origin);
  if (!original || original === preview || new URL(original).origin !== new URL(preview).origin) return;
  await paintPhoto(original, signal, paint);
}
