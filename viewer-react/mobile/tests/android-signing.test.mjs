// What a release build does with the four values of the upload key, asked of Gradle itself. The dry runs build
// nothing, but Gradle needs Java, the Android SDK and the folder that `npx cap update android` makes.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const android = path.join(path.dirname(fileURLToPath(import.meta.url)), '../android');
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || existsSync(path.join(android, 'local.properties'));

/** The version of the Java that gradlew takes, or NaN. The one inside Android Studio is not on the PATH. */
function javaVersion() {
  const java = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin/java') : 'java';
  return Number(/version "(\d+)/.exec(spawnSync(java, ['-version'], { encoding: 'utf8' }).stderr)?.[1]);
}

const ready = sdk && existsSync(path.join(android, 'capacitor-cordova-android-plugins')) && javaVersion() >= 17;
const skip = !ready && 'needs Java 17 or newer and the Android SDK, and npx cap update android first';

const KEY = ['ATLAS_UPLOAD_STORE_FILE', 'ATLAS_UPLOAD_STORE_PASSWORD', 'ATLAS_UPLOAD_KEY_ALIAS', 'ATLAS_UPLOAD_KEY_PASSWORD'];
/** How "Generate Signed App Bundle or APK" in Android Studio hands over the key that was chosen there. */
const STUDIO_KEY = ['store.file', 'store.password', 'key.alias', 'key.password'].map((name) => `-Pandroid.injected.signing.${name}=made-up`);

/** What Gradle answers to a task when only these values of the upload key are set. */
function gradle(task, set = [], more = []) {
  // An empty property also hides a real one in the person's own gradle.properties.
  const values = KEY.map((name) => `-P${name}=${set.includes(name) ? 'made-up' : ''}`);
  const args = [task, '--dry-run', '--no-daemon', '--console=plain', ...values, ...more];
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !KEY.includes(name)));
  const options = { cwd: android, encoding: 'utf8', env };
  const run = process.platform === 'win32'
    ? spawnSync(`"${path.join(android, 'gradlew.bat')}" ${args.join(' ')}`, { ...options, shell: true })
    : spawnSync(path.join(android, 'gradlew'), args, options);
  return { ok: run.status === 0, said: `${run.stdout}${run.stderr}` };
}

test('a release build with half of an upload key stops, and names what is missing', { skip }, () => {
  const { ok, said } = gradle(':app:bundleRelease', ['ATLAS_UPLOAD_STORE_FILE', 'ATLAS_UPLOAD_KEY_ALIAS']);
  assert.equal(ok, false, said);
  assert.match(said, /Not set: ATLAS_UPLOAD_STORE_PASSWORD, ATLAS_UPLOAD_KEY_PASSWORD\.\r?\n/);
});

// The bundle has the same file name with a key and without one.
test('a release build without an upload key says that its files are unsigned', { skip }, () => {
  const { ok, said } = gradle(':app:bundleRelease');
  assert.equal(ok, true, said);
  assert.equal(said.match(/^.*unsigned.*$/gm)?.length, 1, said);
});

test('a release build with the whole key, and a debug build, have nothing to say about it', { skip }, () => {
  for (const { ok, said } of [gradle(':app:bundleRelease', KEY), gradle(':app:assembleDebug', [KEY[0]])]) {
    assert.equal(ok, true, said);
    assert.doesNotMatch(said, /unsigned|Not set/);
  }
});

// Gradle signs with that key, whatever is set of the upload key.
test('a release build with a key from Android Studio goes on, and does not call its files unsigned', { skip }, () => {
  for (const set of [[], [KEY[0]]]) {
    const { ok, said } = gradle(':app:bundleRelease', set, STUDIO_KEY);
    assert.equal(ok, true, said);
    assert.doesNotMatch(said, /unsigned|Not set/);
  }
});
