import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ICONS, layout, manifest, packageVersion } from '../packaging/msix/layout.mjs';

const read = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
const config = { ...read, version: '1.2.3' };
const env = {
  MSIX_IDENTITY_NAME: '12345Example.CompanionAtlas',
  MSIX_PUBLISHER: 'CN=00000000-0000-0000-0000-000000000000',
  MSIX_PUBLISHER_DISPLAY_NAME: 'Example & Sons "Maps"',
};

test('the Store package has a version that Partner Center takes', () => {
  assert.equal(packageVersion('1.0.0'), '1.0.0.0');
  assert.equal(packageVersion('12.3.45'), '12.3.45.0');
  for (const version of ['0.3.3', '01.0.0', '1.0', '1.0.0-rc.1']) assert.throws(() => packageVersion(version), /from 1\.0\.0/);
});

test('the Store package carries the identity it is given, and is never made without one', () => {
  const text = manifest(config, 'arm64', env);
  assert.match(text, /<Identity Name="12345Example\.CompanionAtlas" Publisher="CN=0{8}-0{4}-0{4}-0{4}-0{12}" Version="1\.2\.3\.0" ProcessorArchitecture="arm64"\/>/);
  assert.match(text, /<PublisherDisplayName>Example &#38; Sons &#34;Maps&#34;<\/PublisherDisplayName>/);
  assert.throws(() => manifest(config, 'x64', { ...env, MSIX_PUBLISHER: '' }), /Set MSIX_PUBLISHER to/);
  assert.throws(() => manifest(config, 'x86', env), /not x86/);
});

test('the Store package opens the files that the installers register', () => {
  const types = [...manifest(config, 'x64', env).matchAll(/<uap:FileType>\.(\w+)</g)].map((match) => match[1]);
  assert.deepEqual(types, config.bundle.fileAssociations.flatMap(({ ext }) => ext));
});

test('the Store package may ask for a position, and names its capabilities in the order Windows takes', () => {
  const [, list] = /<Capabilities>([^]*)<\/Capabilities>/.exec(manifest(config, 'x64', env));
  assert.deepEqual([...list.matchAll(/<([\w:]+) Name="([^"]+)"\/>/g)].map(([, kind, name]) => [kind, name]), [
    ['Capability', 'internetClient'],
    ['rescap:Capability', 'runFullTrust'],
    ['DeviceCapability', 'location'],
  ]);
});

test('the Store package holds the app, its licences and an icon of every size', () => {
  const made = mkdtempSync(path.join(tmpdir(), 'atlas-msix-test-'));
  // `npm run notices` writes the real ones. Any file will do here.
  const resources = Object.fromEntries(Object.values(config.bundle.resources)
    .map((to) => [path.join(made, path.basename(to)), to]));
  try {
    for (const file of Object.keys(resources)) writeFileSync(file, 'a licence');
    writeFileSync(path.join(made, 'app.exe'), 'the app');
    const folder = path.join(made, 'package');
    layout({ ...config, bundle: { ...config.bundle, resources } }, 'x64', env, path.join(made, 'app.exe'), folder);
    const has = (file) => existsSync(path.join(folder, file));
    const text = readFileSync(path.join(folder, 'AppxManifest.xml'), 'utf8');
    const [, executable] = /Executable="([^"]+)"/.exec(text);
    assert.equal(readFileSync(path.join(folder, executable), 'utf8'), 'the app');
    for (const file of Object.values(resources)) assert.ok(has(file), file);
    for (const [, file] of text.matchAll(/(Assets\\\w+\.png)/g)) assert.ok(has(file.replace('\\', '/')), file);
    for (const [name, size] of Object.entries(ICONS)) {
      const png = readFileSync(path.join(folder, 'Assets', `${name}.png`));
      assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [size, size], name);
    }
  } finally {
    rmSync(made, { recursive: true, force: true });
  }
});
