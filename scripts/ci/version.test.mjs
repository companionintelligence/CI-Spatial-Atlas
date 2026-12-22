// Every part of Atlas has the same version: the release tag, /healthz, every store listing and
// "About Atlas" say this number.
// Run with `npm run test:ci`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (file) => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('every part of Atlas has the version in package.json', () => {
  const stated = {
    'server/src/version.ts': /^export const VERSION = '([^']+)';$/m.exec(read('server/src/version.ts'))?.[1],
    'viewer-react/mobile/ios/version.xcconfig':
      /^MARKETING_VERSION = (\S+)$/m.exec(read('viewer-react/mobile/ios/version.xcconfig'))?.[1],
    'viewer-react/desktop/src-tauri/Cargo.toml':
      /^version = "([^"]+)"$/m.exec(read('viewer-react/desktop/src-tauri/Cargo.toml'))?.[1],
    'viewer-react/desktop/src-tauri/tauri.conf.json': JSON.parse(read('viewer-react/desktop/src-tauri/tauri.conf.json')).version,
    'viewer-react/quest/twa-manifest.json': JSON.parse(read('viewer-react/quest/twa-manifest.json')).appVersion,
  };
  for (const folder of ['packages/story-schema', 'server', 'viewer-react', 'viewer-react/desktop', 'viewer-react/mobile']) {
    stated[`${folder}/package.json`] = JSON.parse(read(`${folder}/package.json`)).version;
  }
  const { version } = JSON.parse(read('package.json'));
  assert.deepEqual(stated, Object.fromEntries(Object.keys(stated).map((file) => [file, version])));
});
