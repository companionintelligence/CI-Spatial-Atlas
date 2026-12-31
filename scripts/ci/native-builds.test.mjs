// How the builds of the phone and desktop apps start, and that they also run the tests of the apps' own code, which
// nothing else does. Run by `npm run test:ci`.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const folder = new URL('../../.github/workflows/', import.meta.url);
const workflow = (name) => readFileSync(new URL(name, folder), 'utf8').replaceAll('\r\n', '\n');
/** The steps of all its jobs, in their order. */
const steps = (name) => workflow(name).split('\n      - ');

// The organisation's rule (README.md, "CI and releases"). A new trigger works from the pull request that adds it.
test('only critical-recovery.yml starts by itself', () => {
  const triggers = (name) => /\non:\n((?: .*\n|\n)+)/.exec(workflow(name))[1].match(/^ {2}\w+(?=:)/gm).map((line) => line.trim());
  for (const name of readdirSync(folder)) {
    if (name !== 'critical-recovery.yml') assert.deepEqual(triggers(name), ['workflow_dispatch'], name);
  }
});

test('desktop-build.yml runs the Rust tests, on the one system that has them all', () => {
  const all = steps('desktop-build.yml');
  const at = all.findIndex((step) => /^ {8}run: cargo test --locked$/m.test(step));
  assert.match(all[at] ?? '', /^ {8}if: runner\.os == 'macOS'$/m);
  // The crate does not compile without the icons, the notices and the web app, which the build makes.
  assert.ok(all.findIndex((step) => step.startsWith('name: Build installer\n')) < at, 'after the build');
});

// Gradle refuses to run them without the name of a device (viewer-react/mobile/android/app/build.gradle).
test('mobile-build.yml runs the Android tests on the emulator that it has started', () => {
  const all = steps('mobile-build.yml');
  const at = all.findIndex((step) => /^ {8}run: \.\/gradlew connectedDebugAndroidTest /m.test(step));
  const port = /\/emulator" .* -port (\d+) /.exec(all[at - 1] ?? '')?.[1];
  assert.ok(port, 'the step before starts it');
  assert.match(all[at], new RegExp(`^ {10}ANDROID_SERIAL: emulator-${port}$`, 'm'));
});
