import { buildScrapbookStory, type MediaItem } from '@companion-atlas/story';
import { isConnectedMemoryPhoto } from '../memory/freshMedia.js';
import { mediaFull, mediaThumb, type AtlasMemory } from '../model/atlasModel.js';
import { paintPhoto } from '../renderers/xr/memoryPhoto.js';
import { isInlinePhoto } from '../ui/safeUrl.js';

export class HistoryFileError extends Error {}

// paintPhoto bounds the compressed input, renews expired Memory links once
// and releases each bitmap. Only canvas pixels travel, never source metadata.
async function portableStill(memory: AtlasMemory, signal: AbortSignal) {
  for (const src of new Set([mediaFull(memory), mediaThumb(memory)])) {
    if (!src || !(isInlinePhoto(src) || isConnectedMemoryPhoto(src))) continue;
    let photo = '';
    await paintPhoto(src, signal, image => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      photo = canvas.toDataURL('image/jpeg', 0.88);
    }, 'error');
    signal.throwIfAborted();
    if (isInlinePhoto(photo)) return photo;
  }
}

/** History Studio only. Never give the story builder a signed original or
 * thumbnail, or let a second attachment enter through a source-story join. */
export async function historyFile(
  rows: AtlasMemory[], title: string, signal: AbortSignal, progress: (message: string) => void,
): Promise<Blob> {
  signal.throwIfAborted();
  const story = buildScrapbookStory(rows.map(row => ({ ...row, media: undefined })), { title, visibility: 'private' });
  const scenes = new Map(story.scenes.map(s => [s.id, s]));
  const media: MediaItem[] = [];
  for (const [index, row] of rows.entries()) {
    if (!row.media) continue;
    const stop = 'Stop ' + (index + 1);
    if (row.media.kind === 'video') {
      throw new HistoryFileError(stop + ' contains a video. Remove that stop to save a photo story. No file was saved.');
    }
    const scene = scenes.get('sb-' + row.id);
    const src = mediaFull(row);
    progress('Preparing stop ' + (index + 1) + ' of ' + rows.length + '…');
    // Preserve bundled, credited sample paths without copying their bytes.
    const uri = src && /^\/stories\/[a-z0-9_-]+\.jpg$/i.test(src) ? src : await portableStill(row, signal);
    signal.throwIfAborted();
    if (!uri || !scene?.camera?.location) {
      throw new HistoryFileError(stop + ' has a photo that could not be included. Reconnect Memory or remove that stop. No file was saved.');
    }
    const id = 'sb-media-' + row.id;
    media.push({
      id, kind: 'image', uri, location: row.media.location ?? scene.camera.location, caption: scene.title,
      locationName: scene.place, description: scene.narrative,
      capturedAt: typeof scene.time === 'string' && !scene.timeEstimated ? scene.time : undefined,
    });
    scene.mediaIds = [id];
  }
  const json = JSON.stringify({ ...story, media }, null, 2);
  if (/X-Amz-(?:Signature|Credential|Security-Token)/i.test(json)) {
    throw new HistoryFileError('Remove temporary Memory links from the story title or notes before saving.');
  }
  const file = new Blob([json], { type: 'application/json' });
  if (file.size > 64 * 1024 * 1024) throw new HistoryFileError('The story exceeds 64 MB. Remove a stop and try again.');
  return file;
}
