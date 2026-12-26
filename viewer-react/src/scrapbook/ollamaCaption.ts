/** No discovery, probing or download on page load. Only an explicit editor
 * request may reach this loopback address. Never accept destinations from
 * a story, a query string, or a Companion Hub. */
const endpoint = 'http://127.0.0.1:11434/api/';
const localModels = [
  'gemma3:1b', 'llama3.2:1b', 'qwen2.5:1.5b', 'llama3.2:3b',
  'qwen2.5:3b', 'gemma3:4b', 'gemma3:latest', 'llama3.2:latest',
];
const allowed = new Set([...localModels, 'gemma4:e4b', 'llava:7b', 'llava:latest', 'gemma3:12b']);

/**
 * The origin that Ollama has to be told to allow, or null for one that it allows by default: this
 * device's own pages, and the desktop app on macOS and Linux (`tauri://localhost`).
 */
export function originToAllow({ protocol, hostname, origin }: Pick<Location, 'protocol' | 'hostname' | 'origin'> = location): string | null {
  return /^https?:$/.test(protocol) && !['localhost', '127.0.0.1', '0.0.0.0'].includes(hostname) ? origin : null;
}

export function localModelHelp() {
  const origin = originToAllow();
  if (!origin) return 'Check that Ollama is running on this computer.';
  return 'Allow local network access for ' + origin +
    ' in your browser. Check that Ollama is running with ' + origin + ' in OLLAMA_ORIGINS.';
}

export async function localRequest(path: 'tags' | 'generate', signal: AbortSignal, payload?: object) {
  signal.throwIfAborted();
  const response = await fetch(endpoint + path, {
    signal, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store',
    ...(payload && {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    }),
  });
  if (!response.ok) throw new Error('Ollama unavailable');
  return response.json();
}

interface Installed {
  model?: string; name?: string; size?: number;
  remote_host?: string; remote_model?: string; details?: { format?: string };
}

export async function installedModel(names: string[], signal: AbortSignal): Promise<string> {
  // Exclude cloud aliases, custom tags and models with no installed weights.
  // An absent model must never trigger a pull or a fallback to a cloud API.
  const inventory = await localRequest('tags', signal);
  const model = names.find(name => allowed.has(name) && Array.isArray(inventory?.models) &&
    inventory.models.some((m: Installed | null) =>
      m?.model === name && m.name === name && !m.remote_host && !m.remote_model &&
      m.details?.format === 'gguf' && (m.size ?? 0) > 100_000_000));
  if (!model) throw new Error('No installed model');
  return model;
}

export async function localInference(prompt: string, signal: AbortSignal, format?: object): Promise<string> {
  const model = await installedModel(localModels, signal);
  const answer = await localRequest('generate', signal, {
    model, prompt, stream: false, format, options: { temperature: 0, num_predict: 200, num_ctx: 2048 },
  });
  if (answer?.model !== model || answer.done !== true || answer.done_reason === 'length' ||
      typeof answer.response !== 'string') throw new Error('Incomplete generation');
  return answer.response;
}
