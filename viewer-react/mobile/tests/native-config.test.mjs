import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const config = await readFile(path.join(here, '../capacitor.config.ts'), 'utf8');
const versionConfig = await readFile(path.join(here, '../ios/version.xcconfig'), 'utf8');
const appGradle = await readFile(path.join(here, '../android/app/build.gradle'), 'utf8');
const pkg = JSON.parse(await readFile(path.join(here, '../package.json'), 'utf8'));
const androidIgnore = await readFile(path.join(here, '../android/.gitignore'), 'utf8');

test('Atlas mobile bundles the viewer and uses its stable app identifier', () => {
  assert.match(config, /appId:\s*'com\.companionintelligence\.atlas'/);
  assert.match(config, /appName:\s*'Companion Atlas'/);
  assert.match(config, /webDir:\s*'\.\.\/dist'/);
  assert.doesNotMatch(config, /server:\s*\{[^}]*url:/s);
});

test('Atlas mobile keeps map and Memory services on HTTPS', () => {
  assert.match(config, /androidScheme:\s*'https'/);
  assert.doesNotMatch(config, /allowMixedContent:\s*true/);
  assert.match(config, /zoomEnabled:\s*true/);
});

// ios/version.xcconfig is the one version source: the Android build reads versionName and
// versionCode from it with the patterns below (android/app/build.gradle), and the release
// workflow checks the tag against MARKETING_VERSION.
test('Atlas mobile version is a release version with a whole-number build', () => {
  assert.match(appGradle, /rootProject\.file\('\.\.\/ios\/version\.xcconfig'\)/);
  const versionName = /^MARKETING_VERSION\s*=\s*(\S+)/m.exec(versionConfig)?.[1];
  const versionCode = /^CURRENT_PROJECT_VERSION\s*=\s*(\d+)\s*$/m.exec(versionConfig)?.[1];
  assert.match(versionName ?? '', /^\d+\.\d+\.\d+$/);
  assert.ok(Number(versionCode) >= 1);
});

// The APK carries the app's licence and the third-party notices in its assets. They are
// generated, from the lockfiles and Gradle's resolved libraries, not committed.
test('Atlas mobile writes the licence notices into the Android assets', () => {
  assert.match(pkg.scripts.notices, /scripts\/third-party-notices\.mjs --scope web,android --gradle android --out android\/app\/src\/main\/assets\/licenses$/);
  assert.match(androidIgnore, /^app\/src\/main\/assets\/licenses\r?$/m);
});

// The viewer calls the app through names only: a method or event that one platform lacks fails
// on a phone and nowhere else.
test('Both apps offer every AtlasShell method and event the viewer uses', async () => {
  const read = (file) => readFile(path.join(here, '..', file), 'utf8');
  const viewer = await read('../src/native/atlasShell.ts');
  const swift = await read('ios/App/App/AtlasShellPlugin.swift');
  const java = await read('android/app/src/main/java/com/companionintelligence/atlas/AtlasShellPlugin.java');

  const calls = new Set([...viewer.matchAll(/\bapp\.(\w+)\(/g)].map((m) => m[1]).filter((m) => m !== 'addListener'));
  const events = new Set([...viewer.matchAll(/app\.addListener\('(\w+)'/g)].map((m) => m[1]));
  assert.deepEqual([...calls].sort(), ['leave', 'save', 'share']);
  assert.deepEqual([...events].sort(), ['back', 'fileOpened']);

  for (const method of calls) assert.match(java, new RegExp(`@PluginMethod\\s+public void ${method}\\(PluginCall`));
  for (const event of events) assert.ok(java.includes(`notifyListeners("${event}"`), `Android never sends ${event}`);
  // iOS has no back gesture for an app to answer, so it never asks to leave either.
  for (const method of ['save', 'share']) assert.ok(swift.includes(`CAPPluginMethod(name: "${method}"`), method);
  assert.ok(swift.includes('notifyListeners("fileOpened"'));

  assert.match(await read('ios/App/App/AtlasViewController.swift'), /registerPluginInstance\(AtlasShellPlugin\(\)\)/);
  assert.match(await read('ios/App/App/SceneDelegate.swift'), /rootViewController = AtlasViewController\(\)/);
  assert.match(await read('android/app/src/main/java/com/companionintelligence/atlas/MainActivity.java'),
    /registerPlugin\(AtlasShellPlugin\.class\);\s+super\.onCreate/);
});

test('Both apps are offered for the map files Atlas imports', async () => {
  const plist = await readFile(path.join(here, '../ios/App/App/Info.plist'), 'utf8');
  const manifest = await readFile(path.join(here, '../android/app/src/main/AndroidManifest.xml'), 'utf8');
  for (const type of ['com.google.earth.kml', 'com.google.earth.kmz', 'com.topografix.gpx', 'public.geojson']) {
    assert.ok(plist.includes(`<string>${type}</string>`), type);
  }
  for (const type of ['application/vnd.google-earth.kml+xml', 'application/vnd.google-earth.kmz', 'application/gpx+xml', 'application/geo+json']) {
    assert.equal(manifest.split(`android:mimeType="${type}"`).length - 1, 2, `${type}: opened and shared`);
  }
});

// color-mix() needs Safari 16.2 and Chrome 111. An older one draws panels with no background.
test('Atlas mobile runs only where the interface can be drawn', async () => {
  const project = await readFile(path.join(here, '../ios/App/App.xcodeproj/project.pbxproj'), 'utf8');
  const targets = [...project.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(targets)], ['16.4']);
  assert.match(config, /minWebViewVersion: 111\b/);
  const page = /errorPath: '([^']+)'/.exec(config)?.[1];
  await readFile(path.join(here, '../../public', page), 'utf8');
});
