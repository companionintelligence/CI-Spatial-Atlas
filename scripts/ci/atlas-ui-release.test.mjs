import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkSite, etag, original, promote, uploadedVersion } from './atlas-ui-release.mjs';

const candidate = '3c025b81-3883-4b0f-80da-b498fc07d0df';
function release() {
  const calls = [];
  const deployment = version_id => ({ id: 'deployment-' + version_id, versions: [{ version_id, percentage: 100 }] });
  const traffic = [deployment(original), deployment(original), deployment(candidate)];
  const resources = {
    script: { etag },
    bindings: Array.from({ length: 9 }, (_, i) => ({ name: 'binding' + i, type: 'plain_text', text: 'unchanged' })),
    script_runtime: {
      assets: { not_found_handling: 'none' }, compatibility_date: '2026-09-28',
      compatibility_flags: ['nodejs_compat'], usage_model: 'standard',
    },
  };
  const versions = {
    [original]: { id: original, resources },
    [candidate]: { id: candidate, resources: structuredClone(resources) },
  };
  return {
    calls, traffic, versions,
    current: () => { calls.push('current'); return traffic.shift(); },
    version: id => { calls.push('version ' + id); return versions[id]; },
    upload: () => { calls.push('upload'); return candidate; },
    activate: id => { calls.push('activate ' + id); },
  };
}

test('the original must still serve all traffic after upload and the candidate must match before activation', async () => {
  const fixture = release();
  fixture.versions[candidate].resources.bindings.reverse();
  assert.equal(await promote(fixture), candidate);
  assert.deepEqual(fixture.calls, [
    'current', 'version ' + original, 'upload', 'version ' + candidate, 'current', 'activate ' + candidate, 'current',
  ]);
});

for (const [name, change] of [
  ['missing version', f => { f.traffic[0] = undefined; }],
  ['different active version', f => { f.traffic[0].versions[0].version_id = candidate; }],
  ['partial traffic', f => { f.traffic[0].versions[0].percentage = 95; }],
  ['extra version', f => { f.traffic[0].versions.push({ version_id: candidate, percentage: 0 }); }],
  ['wrong live code', f => { f.versions[original].resources.script.etag = 'unexpected'; }],
  ['incomplete metadata', f => { delete f.versions[original].resources.script_runtime; }],
]) {
  test('refuse upload on ' + name, async () => {
    const f = release();
    change(f);
    await assert.rejects(promote(f), /Unexpected live|Worker code|Missing bindings/);
    assert.equal(f.calls.includes('upload'), false);
  });
}

for (const [name, change] of [
  ['wrong receipt', f => { f.upload = () => original; }],
  ['wrong version response', f => { f.versions[candidate].id = original; }],
  ['changed Worker', f => { f.versions[candidate].resources.script.etag = 'changed'; }],
  ['missing binding', f => { f.versions[candidate].resources.bindings.pop(); }],
  ['changed binding', f => { f.versions[candidate].resources.bindings[0].text = 'changed'; }],
  ['different headers', f => { f.versions[candidate].resources.script_runtime.assets.headers = ['changed']; }],
  ['new deployment during upload', f => { f.traffic[1].id = 'other'; }],
  ['redistributed traffic', f => { f.traffic[1].versions[0].percentage = 95; }],
]) {
  test('refuse activation on ' + name, async () => {
    const f = release();
    change(f);
    await assert.rejects(promote(f), /version|bindings|Bindings|Deployment/);
    assert.equal(f.calls.some(call => call.startsWith('activate')), false);
  });
}

test('report an incomplete rollout', async () => {
  const f = release();
  f.traffic[2].versions[0].percentage = 99;
  await assert.rejects(promote(f), /traffic split/);
  assert.equal(f.calls.at(-2), 'activate ' + candidate);
});

test('use only a unique Wrangler version-upload receipt for the intended Worker', () => {
  const row = { type: 'version-upload', worker_name: 'ci-atlas-prod', version_id: candidate };
  const line = JSON.stringify(row) + '\n';
  assert.equal(uploadedVersion('{"type":"other"}\n' + line), candidate);
  for (const log of [line + line, '{}', '', JSON.stringify({ ...row, worker_name: 'other' }),
    JSON.stringify({ ...row, version_id: original }), JSON.stringify({ ...row, version_id: '../invalid' })]) {
    assert.throws(() => uploadedVersion(log));
  }
});

test('check both new scripts, headset privacy, manifest, Android links and API health', async () => {
  const html = path => '<script src="/assets/' + (path.includes('headset') ? 'headset' : 'index') + '-build.js"></script>' +
    '<link href="/assets/' + (path.includes('headset') ? 'headset' : 'styles') + '-build.css">';
  const responses = {
    '/': ['text/html', html('/')],
    '/headset/': ['text/html', html('/headset/')],
    '/headset/manifest.webmanifest': ['application/manifest+json', '{}'],
    '/.well-known/assetlinks.json': ['application/json', '[]'],
    '/healthz': ['application/json', '{"ok":true,"service":"companion-atlas"}'],
  };
  const assets = {
    '/assets/index-build.js': ['text/javascript', './mapApp-view.js'],
    '/assets/mapApp-view.js': ['application/javascript', 'map'],
    '/assets/styles-build.css': ['text/css', 'map style'],
    '/assets/headset-build.js': ['text/javascript', 'headset'],
    '/assets/headset-build.css': ['text/css', 'headset style'],
  };
  Object.assign(responses, structuredClone(assets));
  const read = path => path.endsWith('.html') ? html(path) : Buffer.from(assets[path.replace('../viewer-react/dist', '')][1]);
  const request = url => {
    const [type, body] = responses[new URL(url).pathname];
    return new Response(body, { headers: { 'Content-Type': type } });
  };
  await checkSite(request, read);
  for (const path of Object.keys(assets)) {
    responses[path][1] = 'previous revision';
    await assert.rejects(checkSite(request, read), /Wrong asset revision/);
    responses[path][1] = assets[path][1];
  }
  await assert.rejects(checkSite(request, path => html(path).replace('build', 'other')), /not live/);
  responses['/healthz'][1] = '{}';
  await assert.rejects(checkSite(request, read), /health check/);
  responses['/.well-known/assetlinks.json'][0] = 'text/html';
  await assert.rejects(checkSite(request, read), /assetlinks/);
  responses['/headset/'][1] += 'cloudflareinsights';
  await assert.rejects(checkSite(request, read), /analytics/);
});

test('workflow is manual, dry by default and excludes migration and trigger changes', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/release-atlas-ui.yml', import.meta.url), 'utf8');
  assert.match(yaml, /\non:\n  workflow_dispatch:\n/);
  assert.match(yaml, /type: boolean\n        default: false/);
  assert.match(yaml, /inputs.deploy && github.ref == 'refs\/heads\/main' && 'production' \|\| 'dry-run'/);
  assert.match(yaml, /group: .*inputs.deploy && 'deploy-cloudflare'/);
  assert.match(yaml, /wrangler versions upload --dry-run/);
  assert.match(yaml, /sha256sum --check/);
  assert.doesNotMatch(yaml, /push:|pull_request:|wrangler (deploy|d1|triggers)|migrations apply/);
  if (process.platform !== 'win32') {
    const guard = yaml.match(/- name: Deploy only from main[\s\S]*?run: \|\n([\s\S]*?)\n\n/)[1];
    const run = (DEPLOY, GITHUB_REF) => spawnSync('bash', ['-c', guard], { env: { DEPLOY, GITHUB_REF } }).status;
    assert.equal(run('true', 'refs/heads/feature'), 1);
    assert.equal(run('true', 'refs/heads/main'), 0);
    assert.equal(run('false', 'refs/heads/feature'), 0);
  }
});
