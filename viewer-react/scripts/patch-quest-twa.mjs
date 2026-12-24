// patch-quest-twa.mjs: make the Quest project that Meta's packaging tool writes fit Meta's release rules.
//
// The Quest app is an Android package that opens https://atlas.ci.computer/headset/ in VR.
// @meta-quest/bubblewrap-cli writes the Android project from viewer-react/quest/twa-manifest.json,
// but with an older target SDK and hand tracking declared, and without the entries that
// https://developers.meta.com/vr/resources/publish-mobile-manifest/ asks of a release. This edits
// the two generated files. It stops when it cannot find what it changes, so a new version of the
// tool is looked at rather than shipped half patched. Run it once after every `update`:
//
//   cd viewer-react/quest
//   bubblewrap update --skipVersionUpgrade      # reads the icons and the manifest from the live site
//   node ../scripts/patch-quest-twa.mjs
//   bubblewrap build --signingKeyPath=<key outside this repository> --signingKeyAlias=atlas-quest
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PROJECT = resolve(dirname(fileURLToPath(import.meta.url)), '../quest/app');

const TARGET_SDK = 34;
/** The controls are finished for these two. Add a headset here once it has been tried. */
const DEVICES = 'quest3|quest3s';

/** Replaces the one place that matches; none, or more than one, means the generated file has changed. */
function replaceOnce(text, pattern, replacement, what) {
  const found = text.match(new RegExp(pattern, 'g'))?.length ?? 0;
  if (found !== 1) {
    throw new Error(`${what}: found ${found} places to change, expected 1. Run \`bubblewrap update\` first; if it still fails, the tool writes a different project now.`);
  }
  return text.replace(pattern, replacement);
}

/** app/build.gradle. */
export function patchGradle(text) {
  const compiled = replaceOnce(text, /compileSdkVersion \d+/, `compileSdkVersion ${TARGET_SDK}`, 'compileSdkVersion');
  return replaceOnce(compiled, /targetSdkVersion \d+/, `targetSdkVersion ${TARGET_SDK}`, 'targetSdkVersion');
}

/** app/src/main/AndroidManifest.xml. */
export function patchManifest(text) {
  const steps = [
    [/<manifest(?![^>]*installLocation)/, '<manifest android:installLocation="auto"', 'installLocation'],
    // Controllers only for version 1, so neither the permission nor the feature.
    [/\s*<uses-permission\s+android:name="com\.oculus\.permission\.HAND_TRACKING"\s*\/>/, '', 'the hand tracking permission'],
    [/\s*<uses-feature\s+android:name="oculus\.software\.handtracking"[^>]*\/>/, '', 'the hand tracking feature'],
    [
      /(<uses-feature\s+android:name="android\.hardware\.vr\.headtracking"\s+android:required=)"false"/,
      '$1"true"',
      'head tracking',
    ],
    [
      /(<application\b(?:[^>"]|"[^"]*")*>)/,
      `$1\n        <meta-data android:name="com.oculus.supportedDevices" android:value="${DEVICES}" />`,
      'the application element',
    ],
    [
      /<activity\s+android:name="LauncherActivity"(?![^>]*excludeFromRecents)/,
      '$&\n            android:excludeFromRecents="true"',
      'the launch activity',
    ],
  ];
  return steps.reduce((xml, [pattern, replacement, what]) => replaceOnce(xml, pattern, replacement, what), text);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const files = [
    [join(PROJECT, 'build.gradle'), patchGradle],
    [join(PROJECT, 'src/main/AndroidManifest.xml'), patchManifest],
  ];
  try {
    // Work out both before writing either, so a failure leaves the project as the tool wrote it.
    const patched = files.map(([file, patch]) => [file, patch(readFileSync(file, 'utf8'))]);
    for (const [file, text] of patched) writeFileSync(file, text);
    console.log(`Patched ${files.length} files for Quest release rules: target SDK ${TARGET_SDK}, ${DEVICES}, controllers only.`);
  } catch (error) {
    console.error(`patch-quest-twa: ${error.message}`);
    process.exit(1);
  }
}
