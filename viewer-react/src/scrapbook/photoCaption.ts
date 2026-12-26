import type { AtlasMemory } from '../model/atlasModel.js';
import { paintVisitPhoto } from '../renderers/xr/memoryPhoto.js';
import { installedModel, localRequest } from './ollamaCaption.js';
import { nativePlatform, nativePlugin } from '../native/bridge.js';

// Accept only a locally installed vision model. The image is re-encoded from
// pixels so its URL, original EXIF, camera identifiers and GPS stay out of the
// model input. This is called only by the explicit photo description action.
const models = ['gemma4:e4b', 'gemma3:4b', 'gemma3:12b', 'llava:7b', 'llava:latest'];
const instruction = 'Describe the visible scene in one short sentence. Only visible objects and surroundings. No names, identities, dates, feelings, specific locations or speculation.';
const modalities = {
  expectedInputs: [{ type: 'text', languages: ['en'] }, { type: 'image' }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};
interface VisionModel {
  availability(options: typeof modalities): Promise<string>;
  create(options: typeof modalities & { signal: AbortSignal }): Promise<{
    prompt(input: { role: 'user'; content: { type: string; value: string | Blob }[] }[], options: { signal: AbortSignal }): Promise<string>;
    destroy(): void;
  }>;
}
function browserVision() {
  return (globalThis as typeof globalThis & { LanguageModel?: VisionModel }).LanguageModel;
}
interface Classification { labels: string[]; palette?: string[]; visionUnavailable?: boolean }
function classifier() {
  return nativePlugin<{ classifyPhoto?: (data: { jpeg: string }) => Promise<Classification> }>('AtlasShell');
}
const swatches = new Set(['black', 'charcoal', 'gray', 'silver', 'white', 'beige', 'brown', 'red',
  'orange', 'yellow', 'green', 'teal', 'navy', 'slate blue', 'blue', 'sky blue', 'purple', 'pink']);
export interface PhotoSuggestion { text: string; palette?: boolean; visionUnavailable?: boolean }
export type PhotoEngine = 'browser' | 'ios' | 'ollama';

export function canRunOllama() {
  const agent = globalThis.navigator;
  return nativePlatform() === null && !/Android|iPhone|iPad|iPod|OculusBrowser/i.test(agent?.userAgent ?? '') &&
    !(agent?.platform === 'MacIntel' && agent.maxTouchPoints > 1);
}

// Query only built-in capabilities. No model download, network or local
// service discovery when a person opens the inspector or the studio.
export async function photoEngine(): Promise<PhotoEngine | undefined> {
  if (nativePlatform() === 'ios') return classifier()?.classifyPhoto ? 'ios' : undefined;
  try {
    if (await browserVision()?.availability(modalities) === 'available') return 'browser';
  } catch { /* This browser may support text only. */ }
  return canRunOllama() ? 'ollama' : undefined;
}

export function photoNotice(engine: PhotoEngine) {
  if (engine === 'ios') return 'Apple Vision looks for scenes on this device. If it finds no clear match, Atlas samples the photo’s colors.';
  return engine === 'browser' ? 'Your browser describes photos on this device.' :
    'Describe sends scaled photos to Ollama on this computer.';
}

export function cleanDescription(output: unknown): string {
  if (typeof output !== 'string') throw new Error('Unusable caption');
  const text = output.trim().replace(/^["“]|["”]$/g, '').replace(/\s+/g, ' ');
  if (text.length < 5 || text.length > 400 || /(?:https?:|www\.|<\w|\]\(|^sorry|\b(?:cannot|unable to) (?:see|view|describe)\b)/i.test(text))
    throw new Error('Unusable caption');
  return text;
}

export async function describePhoto(memory: AtlasMemory, signal: AbortSignal, engine?: PhotoEngine): Promise<string> {
  return (await suggestPhoto(memory, signal, engine)).text;
}

export async function suggestPhoto(memory: AtlasMemory, signal: AbortSignal, engine?: PhotoEngine): Promise<PhotoSuggestion> {
  if (memory.media?.kind !== 'image') throw new Error('No still image');
  signal.throwIfAborted();
  engine ??= await photoEngine();
  if (!engine) throw new Error('No installed model');
  const model = engine === 'ollama' ? await installedModel(models, signal) : undefined;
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
  if (engine === 'ios') {
    const answer = await classifier()?.classifyPhoto?.({ jpeg });
    signal.throwIfAborted();
    const tags = answer?.labels.filter(tag => /^[a-z][a-z -]{1,35}$/i.test(tag)).slice(0, 3);
    if (tags?.length) return { text: 'In the photo · ' + tags.join(', ') };
    const colors = [...new Set(answer?.palette?.filter(name => swatches.has(name)))].slice(0, 3);
    if (!colors.length) throw new Error(answer?.visionUnavailable ? 'Vision unavailable' : 'No confident tags');
    return { text: 'Photo colors · ' + colors.join(', '), palette: true, visionUnavailable: answer?.visionUnavailable };
  }
  if (engine === 'browser') {
    const session = await browserVision()?.create({ ...modalities, signal });
    if (!session) throw new Error('No installed model');
    try {
      signal.throwIfAborted();
      const image = new Blob([Uint8Array.from(atob(jpeg), c => c.charCodeAt(0))], { type: 'image/jpeg' });
      const answer = await session.prompt([{ role: 'user', content: [
        { type: 'text', value: instruction }, { type: 'image', value: image },
      ] }], { signal });
      signal.throwIfAborted();
      return { text: cleanDescription(answer) };
    } finally {
      session.destroy();
    }
  }
  const result = await localRequest('generate', signal, {
    model, stream: false, images: [jpeg], ...(model === 'gemma4:e4b' ? { think: false } : {}),
    prompt: instruction,
    options: { temperature: 0, num_predict: 88, num_ctx: 2048 },
  });
  signal.throwIfAborted();
  if (result?.model !== model || result.done !== true || result.done_reason === 'length')
    throw new Error('Incomplete generation');
  return { text: cleanDescription(result.response) };
}
