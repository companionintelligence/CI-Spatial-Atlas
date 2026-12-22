#!/usr/bin/env node
// Fails when an Android build asks for a permission that is not on the list below. A library's
// manifest can add one without any change in ours, and Google Play then shows it to people and may
// ask us to justify it.
//
// Reads the permissions of the built package from standard input, as either tool prints them:
//
//   java -jar bundletool.jar dump manifest --bundle=app.aab \
//     --xpath='/manifest/*[starts-with(name(),"uses-permission")]/@android:name' |
//     node scripts/ci/check-android-permissions.mjs
//   aapt2 dump permissions app.apk | node scripts/ci/check-android-permissions.mjs
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** What the app may ask for. A new entry also needs an answer in the Play Console's data forms. */
export const ALLOWED = [
  'android.permission.INTERNET',
  // The location library checks that there is a connection before it asks Google for a position.
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  // The app's own: AndroidX keeps other apps from sending to receivers it registers.
  'com.companionintelligence.atlas.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
];

/** The permissions in a listing: bundletool prints bare names, aapt2 "uses-permission: name='…'". */
export function permissionsIn(listing) {
  const names = listing.split(/\r?\n/).map((line) => /^(?:uses-permission[\w-]*: name=')?([A-Za-z_][\w.]*)(?:'.*)?$/.exec(line.trim())?.[1]);
  return [...new Set(names.filter(Boolean))].sort();
}

/** What is wrong with a listing, or an empty list. */
export function problems(listing) {
  const found = permissionsIn(listing);
  // Atlas always needs the network, so a listing without it was not read properly.
  if (!found.includes('android.permission.INTERNET')) return ['the listing has no android.permission.INTERNET, so it is not the app\'s'];
  return found
    .filter((name) => !ALLOWED.includes(name))
    .map((name) => `the app asks for ${name}. Remove it in AndroidManifest.xml with tools:node="remove", or add it to scripts/ci/check-android-permissions.mjs and say why`);
}

// The real path, because Node resolves links in this module's own address but not in argv.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const listing = readFileSync(0, 'utf8');
  const found = problems(listing);
  for (const problem of found) console.log(`::error title=Permissions::${problem}`);
  if (found.length > 0) process.exitCode = 1;
  else console.log(`Permissions: ${permissionsIn(listing).join(', ')}`);
}
