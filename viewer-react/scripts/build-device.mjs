// A second, self-contained Vite entry uses exactly the app's directions,
// worker and voice source. It loads no accounts, telemetry or Hub APIs.
import { build } from 'vite';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { readFileSync, readdirSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';

const root = resolve('dist/device-files');
await build({
  configFile: false,
  publicDir: false,
  base: '/device-files/',
  build: { outDir: root, emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: resolve('device.html') } },
});
const files = {};
for (const name of ['device.html', ...readdirSync(resolve(root, 'assets')).map((name) => 'assets/' + name)]) {
  files['/device-files/' + name] = createHash('sha256')
    .update(readFileSync(resolve(root, name)))
    .digest('hex');
}
writeFileSync(resolve(root, 'files.json'), JSON.stringify(files));

// Optionally stage a public regional catalog alongside this build. Never copy
// a Hub maps directory, its search database, or files not named by the catalog.
if (process.env.CI_DEVICE_MAPS) {
  const src = resolve(process.env.CI_DEVICE_MAPS),
    target = resolve('dist/device-maps');
  mkdirSync(target, { recursive: true });
  const catalog = JSON.parse(readFileSync(resolve(src, 'catalog.json'), 'utf8'));
  if (!Array.isArray(catalog) || catalog.length > 200) throw Error('Invalid device catalog');
  for (const { sha256, bytes } of catalog) {
    if (!/^[a-f0-9]{64}$/.test(sha256) || bytes > 256 * 1024 * 1024) throw Error('Invalid regional metadata');
    const name = sha256 + '.cimap';
    const data = readFileSync(resolve(src, name));
    if (bytes !== data.length || createHash('sha256').update(data).digest('hex') !== sha256)
      throw Error('Invalid regional pack');
    writeFileSync(resolve(target, name), data);
  }
  copyFileSync(resolve(src, 'catalog.json'), resolve(target, 'catalog.json'));
}
