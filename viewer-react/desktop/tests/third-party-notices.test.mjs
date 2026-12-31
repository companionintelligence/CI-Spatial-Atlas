import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../../..');
const script = path.join(root, 'scripts/third-party-notices.mjs');
const packageResolved = 'viewer-react/mobile/ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved';

/**
 * The notices data for one scope. It lists the components from the lockfiles alone, so these
 * checks need no install: without one, the licence texts are only reported missing.
 */
function collect(scope) {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-notices-'));
  try {
    const file = path.join(dir, 'notices.json');
    const run = spawnSync(process.execPath, [script, '--scope', scope, '--json', file], {
      encoding: 'utf8',
      env: { ...process.env, ATLAS_NOTICES_STRICT: '' },
    });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(readFileSync(file, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The viewer imports the workspace package @companion-atlas/story, so the bundle carries what
// that package uses: zod and fast-xml-parser. The notices used to skip our own packages
// without looking at their dependencies, and left these two out.
test('the notices list the npm packages the viewer gets through its workspace packages', () => {
  const ids = collect('web').components.map((c) => c.id);
  for (const name of ['zod', 'fast-xml-parser']) {
    assert.ok(ids.some((id) => id.startsWith(`npm:${name}@`)), `${name} is in the web scope`);
  }
  assert.deepEqual(ids.filter((id) => /^npm:@(companion-atlas|companionintelligence)\//.test(id)), [], 'our own packages are not listed');
});

test('the notices list a development package only when the build copies its files into the viewer', () => {
  const names = collect('web').components.map((c) => c.name);
  assert.ok(names.includes('@webxr-input-profiles/assets'), 'the controller models ship');
  assert.ok(!names.includes('vite') && !names.includes('vitest'), 'the build tools do not');
});

// With rustup, cargo can be there without a Rust version to run it.
const noCargo = spawnSync('cargo', ['--version'], { cwd: path.join(root, 'viewer-react/desktop/src-tauri') }).status !== 0;
let desktopData;
/** The desktop scope, collected once: it runs cargo metadata and cargo tree for each target. */
function desktop() {
  desktopData ??= collect('desktop');
  return desktopData;
}

// The executable has only the crates the build compiles for it. Build scripts and proc macros
// get their own copies of a crate, with their own features: the build scripts (through
// tauri-build and tauri-plugin) and the tauri-macros proc macro turn on the HTML handling of
// tauri-utils (dom_query, html5ever and the MPL-2.0 crates cssparser, selectors and
// dtoa-short), which the executable's tauri-utils does not have. The notices once listed
// those, from cargo metadata's merged graph.
test('the desktop notices list only the crates built into the executable', (t) => {
  if (noCargo) {
    t.skip('cargo is not installed');
    return;
  }
  const crates = new Map(desktop().components.map((c) => [c.name, c]));
  for (const name of ['tauri', 'tauri-utils', 'tauri-runtime-wry', 'wry', 'option-ext']) {
    assert.deepEqual(crates.get(name)?.platforms, ['linux', 'macos', 'windows'], `${name} is in every desktop app`);
  }
  for (const name of ['tauri-build', 'tauri-codegen', 'tauri-macros', 'dom_query', 'html5ever', 'cssparser', 'selectors', 'dtoa-short']) {
    assert.ok(!crates.has(name), `${name} is not in the executable`);
  }
});

// webview2-com-sys links Microsoft's WebView2 loader (WebView2LoaderStatic.lib) into the
// Windows executable, and the loader's licence asks for Microsoft's notice in every binary
// redistribution.
test('the desktop notices carry the licence of the WebView2 loader in the Windows app', (t) => {
  if (noCargo) {
    t.skip('cargo is not installed');
    return;
  }
  const data = desktop();
  const crate = data.components.find((c) => c.name === 'webview2-com-sys');
  assert.ok(crate, 'webview2-com-sys is in the desktop scope');
  assert.deepEqual(crate.platforms, ['windows']);
  const text = data.texts.find((x) => x.id === crate.linked?.[0]?.text);
  assert.match(text?.body ?? '', /^Copyright \(C\) Microsoft Corporation\. All rights reserved\./);
  assert.match(text.body, /Redistributions in binary form must reproduce the above\s+copyright notice/);
});

// Xcode fetches the Swift packages after the notices are made, so their licence files are kept in
// scripts/licenses/swift, one for each pinned version.
test('the iOS notices carry the licence of every Swift package and of the Cordova code inside one', () => {
  const data = collect('ios');
  const texts = new Map(data.texts.map((t) => [t.id, t.body]));
  const swift = new Map(data.components.filter((c) => c.ecosystem === 'swift').map((c) => [c.name, c]));
  const { pins } = JSON.parse(readFileSync(path.join(root, packageResolved), 'utf8'));
  assert.equal(swift.size, pins.length);
  for (const { location, state } of pins) {
    const component = swift.get(path.basename(location, '.git'));
    assert.equal(component?.version, state.version, `${location} is listed at its pinned version`);
    assert.match(texts.get(component.texts[0]) ?? '', /^Copyright \(c\) \d{4}.*$/m, `${location} has its own licence file`);
  }
  const capacitor = swift.get('capacitor-swift-pm').texts.map((id) => texts.get(id)).join('\n');
  assert.match(capacitor, /Apache License/);
  assert.match(capacitor, /Copyright 2012 The Apache Software Foundation/);
  assert.ok(!data.components.some((c) => c.name === '@capacitor/android'), 'the Android runtime is not in the iOS app');
});

test('a new version of a Swift package fails a strict run until its licence file is added', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-notices-'));
  try {
    const copy = (file) => cpSync(path.join(root, file), path.join(dir, file), { recursive: true });
    mkdirSync(path.join(dir, 'scripts'));
    ['scripts/third-party-notices.mjs', 'scripts/licenses', 'viewer-react/mobile/package-lock.json', packageResolved].forEach(copy);
    const resolved = JSON.parse(readFileSync(path.join(dir, packageResolved), 'utf8'));
    const [{ location, state }] = resolved.pins;
    state.version = '9.9.9';
    writeFileSync(path.join(dir, packageResolved), JSON.stringify(resolved));
    const run = spawnSync(process.execPath, [path.join(dir, 'scripts/third-party-notices.mjs'), '--scope', 'ios', '--strict'], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    const name = path.basename(location, '.git');
    const errors = run.stderr.split('\n').filter((line) => line.startsWith('error: swift '));
    assert.equal(errors.length, 1, `only the changed package: ${errors.join('\n')}`);
    assert.ok(errors[0].startsWith(`error: swift ${name} 9.9.9: `) && errors[0].endsWith(`scripts/licenses/swift/${name}@9.9.9.txt`), errors[0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// Meta's agreement asks for its copyright line, and its helper is built on Google's, which is
// under Apache-2.0.
test("the Quest notices carry the terms of Meta's and Google's code in the package", () => {
  const data = collect('quest');
  const texts = new Map(data.texts.map((t) => [t.id, t.body]));
  const helper = data.components.find((c) => c.name === 'com.meta.androidbrowserhelper:androidbrowserhelper');
  const terms = helper.texts.map((id) => texts.get(id)).join('\n');
  assert.match(terms, /^Copyright © Meta Platform Technologies, LLC and its affiliates\. All rights reserved\.$/m);
  assert.match(terms, /Copyright 2019 Google LLC/);
  assert.match(terms, /Apache License\s+Version 2\.0/);
});

test('the Quest package turns on no feature, which could add a library that the notices do not list', () => {
  const { features } = JSON.parse(readFileSync(path.join(root, 'viewer-react/quest/twa-manifest.json'), 'utf8'));
  assert.deepEqual(features, {}, 'add the libraries of the feature to QUEST_PACKAGE in scripts/third-party-notices.mjs');
});

test('NOTICE.md and THIRD_PARTY.md are not rewritten from only some of the apps', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-notices-'));
  try {
    for (const file of ['scripts/third-party-notices.mjs', 'scripts/licenses']) cpSync(path.join(root, file), path.join(dir, file), { recursive: true });
    for (const [scope, missing] of [['quest', /web, desktop, ios, android/], ['web,desktop,ios,android,quest', /--gradle/]]) {
      const run = spawnSync(process.execPath, [path.join(dir, 'scripts/third-party-notices.mjs'), '--scope', scope, '--docs'], { encoding: 'utf8' });
      assert.equal(run.status, 1);
      assert.match(run.stderr, missing);
      assert.ok(!existsSync(path.join(dir, 'NOTICE.md')) && !existsSync(path.join(dir, 'THIRD_PARTY.md')));
    }
    // What `gradlew … > report.txt` leaves when Gradle cannot start.
    const report = path.join(dir, 'report.txt');
    writeFileSync(report, '');
    const run = spawnSync(process.execPath, [script, '--scope', 'android', '--gradle-deps', report], { encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /lists no libraries/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('NOTICE.md and THIRD_PARTY.md name the versions the lockfiles pin', () => {
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  const pinned = new Map();
  const pin = (name, version) => pinned.set(name, [...(pinned.get(name) ?? []), version]);
  for (const lock of ['package-lock.json', 'viewer-react/mobile/package-lock.json']) {
    for (const [key, { version }] of Object.entries(JSON.parse(read(lock)).packages)) pin(key.split('node_modules/').pop(), version);
  }
  for (const [, name, version] of read('viewer-react/desktop/src-tauri/Cargo.lock').matchAll(/^name = "([^"]+)"\r?\nversion = "([^"]+)"$/gm)) pin(name, version);
  for (const { location, state } of JSON.parse(read(packageResolved)).pins) pin(path.basename(location, '.git'), state.version);

  // `name` 1.2.3 in the text, `name` | 1.2.3 or [`name`](address) | 1.2.3 in a table. The Android libraries have no lockfile.
  for (const [file, names] of [
    ['NOTICE.md', ['cesium', 'dompurify', 'webview2-com-sys', 'capacitor-swift-pm']],
    ['THIRD_PARTY.md', ['cesium', 'tauri', '@capacitor/geolocation', 'capacitor-swift-pm']],
  ]) {
    const named = [...read(file).matchAll(/`([^`\s]+)`(?:\]\([^)]*\))?(?: \| | )(\d[\w.+-]*)/g)].filter(([, name]) => pinned.has(name));
    const old = named.filter(([, name, version]) => !pinned.get(name).includes(version)).map(([, name, version]) => `${name} ${version}, locked ${pinned.get(name)}`);
    assert.deepEqual(old, [], `${file} is behind the lockfiles. Its last lines say how to write it again.`);
    for (const name of names) assert.ok(named.some((match) => match[1] === name), `${file} names ${name}`);
  }
});
