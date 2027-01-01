// Single-use UI release. Call from server/ only after the pinned build and dry run.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

export const original = '7d11d886-4940-4b42-bf0c-30338b4a2375';
export const etag = '5e0d402a03cbcc34352d711603535873a8afd9a6bdea89eca6b292a4ce4ab96b';
const worker = 'ci-atlas-prod';
const message = 'Atlas map controls on viewer #190 and Worker 0814c092';

function requireMatch(condition, message) {
  if (!condition) throw new Error(message);
}

export function oneVersion(deployment, expected) {
  const [route] = deployment?.versions ?? [];
  requireMatch(deployment?.id && deployment.versions?.length === 1 &&
    route.version_id === expected && route.percentage === 100, 'Unexpected live version or traffic split.');
  return deployment.id;
}

function backend(version, id) {
  const resources = version?.resources;
  const runtime = resources?.script_runtime;
  requireMatch(version?.id === id && resources?.script?.etag === etag, 'Worker code or version mismatch.');
  requireMatch(Array.isArray(resources.bindings) && resources.bindings.length === 9 &&
    runtime?.assets && runtime.compatibility_date === '2026-09-28' &&
    runtime.compatibility_flags?.includes('nodejs_compat') && runtime.usage_model, 'Missing bindings or runtime metadata.');
  return {
    bindings: resources.bindings.toSorted((a, b) => a.name.localeCompare(b.name)),
    runtime,
  };
}

export function uploadedVersion(log) {
  const entries = log.trim().split('\n').map(line => JSON.parse(line)).filter(row => row.type === 'version-upload');
  const [row] = entries;
  requireMatch(entries.length === 1 && row.worker_name === worker &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(row.version_id) &&
    row.version_id !== original, 'Missing or unexpected upload receipt.');
  return row.version_id;
}

// Version upload does not move traffic. Refuse to deploy if another release
// happened during the upload, even if it moved back to the original version.
export async function promote({ current, version, upload, activate }) {
  const previous = oneVersion(await current(), original);
  const before = backend(await version(original), original);
  const candidate = await upload();
  requireMatch(candidate !== original, 'Expected a new version.');
  const after = backend(await version(candidate), candidate);
  // Never log the contents of these objects. They include account configuration.
  requireMatch(isDeepStrictEqual(before, after), 'Bindings or runtime settings changed.');
  requireMatch(oneVersion(await current(), original) === previous, 'Deployment changed during upload.');
  await activate(candidate);
  oneVersion(await current(), candidate);
  return candidate;
}

function upload() {
  const receipt = join(process.env.RUNNER_TEMP, 'atlas-upload.ndjson');
  execFileSync('../node_modules/.bin/wrangler', ['versions', 'upload', '--message', message], {
    stdio: 'inherit', env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: receipt },
  });
  return uploadedVersion(readFileSync(receipt, 'utf8'));
}

async function api(path, body) {
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + process.env.CLOUDFLARE_ACCOUNT_ID +
    '/workers/scripts/' + worker + path;
  const response = await fetch(url, {
    method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(30000), redirect: 'error',
    headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  requireMatch(response.ok, 'Cloudflare ' + path + ' returned HTTP ' + response.status);
  const json = await response.json();
  requireMatch(json.success, 'Cloudflare rejected the request to ' + path);
  return json.result;
}

export async function checkSite(request = fetch, read = readFileSync) {
  const get = async (path, type, headers = {}) => {
    const response = await request('https://atlas.ci.computer' + path, {
      headers, signal: AbortSignal.timeout(20000), redirect: 'error',
    });
    const mime = response.headers.get('content-type')?.split(';')[0];
    requireMatch(response.ok && (mime === type || (type === 'text/javascript' && mime === 'application/javascript')),
      'Unexpected response at ' + path);
    return response;
  };
  // A fresh HTML shell alone does not prove that the immutable assets reached the edge.
  const checkAsset = async path => {
    const response = await get(path, path.endsWith('.css') ? 'text/css' : 'text/javascript');
    const local = read('../viewer-react/dist' + path);
    requireMatch(Buffer.from(await response.arrayBuffer()).equals(local), 'Wrong asset revision at ' + path);
    return local;
  };
  for (const path of ['/', '/headset/']) {
    const html = read('../viewer-react/dist' + path + 'index.html', 'utf8');
    const script = html.match(/src="(\/assets\/(?:index|headset)-[^"]+\.js)"/)?.[1];
    const headers = { Accept: 'text/html' };
    if (path === '/headset/') {
      headers['User-Agent'] = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/41.0 Chrome/140.0.0.0 VR Safari/537.36';
    }
    const live = await (await get(path, 'text/html', headers)).text();
    requireMatch(script && live.includes(script), 'Expected viewer script not live at ' + path);
    const style = html.match(/href="(\/assets\/(?:styles|headset)-[\w-]+\.css)"/)?.[1];
    requireMatch(style && live.includes(style), 'Expected viewer styles not live at ' + path);
    const entry = await checkAsset(script);
    await checkAsset(style);
    if (path === '/') {
      const bundle = entry.toString().match(/\bmapApp-[\w-]+\.js\b/)?.[0];
      requireMatch(bundle, 'Missing map bundle in the viewer entry.');
      await checkAsset('/assets/' + bundle);
    } else {
      requireMatch(!live.includes('cloudflareinsights'), 'Unexpected analytics on the headset page.');
    }
  }
  await get('/headset/manifest.webmanifest', 'application/manifest+json');
  await get('/.well-known/assetlinks.json', 'application/json');
  const health = await (await get('/healthz', 'application/json')).json();
  requireMatch(health.ok === true && health.service === 'companion-atlas', 'Atlas health check failed.');
}

if (import.meta.main) {
  const env = process.env;
  requireMatch(env.DEPLOY === 'true' && env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_REF === 'refs/heads/main' &&
    env.GITHUB_REPOSITORY?.toLowerCase() === 'companionintelligence/ci-spatial-atlas', 'Run only from Atlas main.');
  requireMatch(env.CLOUDFLARE_API_TOKEN && env.CLOUDFLARE_ACCOUNT_ID, 'Missing Cloudflare credentials.');
  console.log('Expected previous version and rollback target: ' + original);
  const candidate = await promote({
    current: async () => (await api('/deployments')).deployments[0],
    version: id => api('/versions/' + id),
    upload,
    activate: id => api('/deployments', {
      strategy: 'percentage', versions: [{ version_id: id, percentage: 100 }],
      annotations: { 'workers/message': message },
    }),
  });
  console.log('Live version: ' + candidate);
  for (let attempt = 0; ; attempt++) {
    try {
      await checkSite();
      break;
    } catch (error) {
      if (attempt >= 5) throw error;
      await wait(10000);
    }
  }
  console.log('Verified live viewer and headset asset bytes, Android links and health.');
}
