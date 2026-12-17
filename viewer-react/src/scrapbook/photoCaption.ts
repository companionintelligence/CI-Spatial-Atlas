import type { AtlasMemory } from '../model/atlasModel.js';
import { paintVisitPhoto } from '../renderers/xr/memoryPhoto.js';
import { installedModel, localRequest } from './ollamaCaption.js';

// Accept only a locally installed vision model. The image is re-encoded from
// pixels so its URL, original EXIF, camera identifiers and GPS stay out of the
// model input. This is called only by the explicit photo description action.
const models = ['gemma4:e4b', 'gemma3:4b', 'gemma3:12b', 'llava:7b', 'llava:latest'];

export function cleanDescription(output: unknown): string {
  if (typeof output !== 'string') throw new Error('Unusable caption');
  const text = output.trim().replace(/^["“]|["”]$/g, '').replace(/\s+/g, ' ');
  if (text.length < 5 || text.length > 400 || /(?:https?:|www\.|<\w|\]\(|^sorry|\b(?:cannot|unable to) (?:see|view|describe)\b)/i.test(text))
    throw new Error('Unusable caption');
  return text;
}

export async function describePhoto(memory: AtlasMemory, signal: AbortSignal): Promise<string> {
  if (memory.media?.kind !== 'image') throw new Error('No still image');
  const model = await installedModel(models, signal);
  signal.throwIfAborted();
  let jpeg = '';
  await paintVisitPhoto(memory, window.location.origin, signal, image => {
    const ratio = Math.min(1, 640 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * ratio));
    canvas.height = Math.max(1, Math.round(image.height * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const encoded = canvas.toDataURL('image/jpeg', 0.86);
    if (encoded.startsWith('data:image/jpeg;base64,')) jpeg = encoded.split(',')[1] ?? '';
  });
  signal.throwIfAborted();
  if (!jpeg) throw new Error('No readable image');
  const result = await localRequest('generate', signal, {
    model, stream: false, images: [jpeg], ...(model === 'gemma4:e4b' ? { think: false } : {}),
    prompt: 'Describe the visible scene in one short sentence. Only visible objects and surroundings. No names, identities, dates, feelings, specific locations or speculation.',
    options: { temperature: 0, num_predict: 88, num_ctx: 2048 },
  });
  signal.throwIfAborted();
  if (result?.model !== model || result.done !== true || result.done_reason === 'length')
    throw new Error('Incomplete generation');
  return cleanDescription(result.response);
}
