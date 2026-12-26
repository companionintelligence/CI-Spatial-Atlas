import type { AtlasMemory } from '../model/atlasModel.js';
import { appendPhotoDescription, captionSeed, maxCaptionLength } from './captions.js';
import { suggestPhoto, type PhotoEngine } from './photoCaption.js';
import { localModelHelp } from './ollamaCaption.js';

export interface PhotoEdit { before?: string; after: string }

export function photoFailure(reason: unknown, engine: PhotoEngine): string {
  const code = reason instanceof Error ? reason.message : '';
  if (code === 'No readable image') return 'Couldn’t read the photo.';
  if (code === 'Not enough room') return 'Shorten the caption to make room.';
  if (code === 'No confident tags') return 'No clear scene tags for this photo.';
  if (code === 'Vision unavailable') return 'Apple Vision couldn’t analyze this photo.';
  if (code === 'Unusable caption' || code === 'Incomplete generation') return 'The suggestion was incomplete or unusable.';
  if (engine !== 'ollama') return 'Couldn’t describe the photo on this device.';
  if (code === 'No installed model') return 'Ollama needs a local vision model such as gemma4:e4b.';
  return localModelHelp();
}

// Decode and release a single frame at a time, even when the story has 12
// photos. Keep all results provisional until the person finishes the batch.
export async function photoDrafts(
  photos: AtlasMemory[], notes: ReadonlyMap<string, string>, engine: PhotoEngine,
  signal: AbortSignal, progress: (step: number) => void,
) {
  const edits = new Map<string, PhotoEdit>();
  let palettes = 0, visionUnavailable = false;
  let failure = '';
  for (const [index, memory] of photos.entries()) {
    signal.throwIfAborted();
    progress(index + 1);
    const request = new AbortController();
    const abort = () => request.abort();
    signal.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(abort, 75_000);
    try {
      const { text: description, palette, visionUnavailable: unavailable } = await suggestPhoto(memory, request.signal, engine);
      request.signal.throwIfAborted();
      const before = notes.get(memory.id);
      // Do not reorder, normalize or trim a handwritten draft.
      const after = before === undefined ? appendPhotoDescription(captionSeed(memory), description)
        : before + (before ? '\n' : '') + description;
      if (after.length > maxCaptionLength) throw new Error('Not enough room');
      edits.set(memory.id, { before, after });
      if (palette) palettes++;
      if (unavailable) visionUnavailable = true;
    } catch (error) {
      signal.throwIfAborted();
      failure = request.signal.aborted ? 'The model took too long.' : photoFailure(error, engine);
      // An unavailable server or missing model affects every remaining stop.
      if (request.signal.aborted || (engine === 'ollama' &&
        (error instanceof TypeError || (error instanceof Error && ['No installed model', 'Ollama unavailable'].includes(error.message))))) break;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }
  signal.throwIfAborted();
  return { edits, failure, palettes, visionUnavailable };
}
