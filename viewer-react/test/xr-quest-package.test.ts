/**
 * The Quest package: the settings Meta's packaging tool reads (quest/twa-manifest.json) and what
 * scripts/patch-quest-twa.mjs changes in the project it writes.
 *
 * The texts below are the parts of @meta-quest/bubblewrap-core 1.24.1's templates that the script
 * touches, as they come out for a Quest app.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { patchGradle, patchManifest } from '../scripts/patch-quest-twa.mjs';

const json = (path: string) => JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));

const GRADLE = `android {
    compileSdkVersion 32
    namespace "com.companionintelligence.atlas.quest"
    defaultConfig {
        applicationId "com.companionintelligence.atlas.quest"
        minSdkVersion 32
        targetSdkVersion 32
        versionCode 9
    }
}
`;

const MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    package="com.companionintelligence.atlas.quest">
    <uses-permission android:name="com.oculus.permission.HAND_TRACKING" />
    <uses-feature
        android:name="android.hardware.vr.headtracking"
        android:required="false"
        android:version="1" />
    <uses-feature
        android:name="oculus.software.handtracking"
        android:required="false" />

    <application
        android:name="Application"
        android:allowBackup="true"
        android:label="@string/appName"
        android:theme="@android:style/Theme.Translucent.NoTitleBar">

        <meta-data android:name="asset_statements" android:resource="@string/assetStatements" />

        <activity android:name="ManageDataLauncherActivity"
            android:excludeFromRecents="true">
        </activity>

        <activity android:name="LauncherActivity"
            android:alwaysRetainTaskState="true"
            android:label="@string/launcherName"
            android:exported="true">
        </activity>
    </application>
</manifest>
`;

describe('patch-quest-twa', () => {
  it('targets the SDK level Meta asks for', () => {
    const patched = patchGradle(GRADLE);
    expect(patched).toContain('compileSdkVersion 34');
    expect(patched).toContain('targetSdkVersion 34');
    // Meta recommends 32 as the oldest, which the tool takes from twa-manifest.json.
    expect(patched).toContain('minSdkVersion 32');
  });

  it('makes the manifest a headset app for Quest 3 and 3S, with controllers only', () => {
    const patched = patchManifest(MANIFEST);
    expect(patched).toMatch(/<manifest android:installLocation="auto" xmlns:android=/);
    expect(patched).toMatch(/android\.hardware\.vr\.headtracking"\s+android:required="true"/);
    expect(patched).not.toMatch(/hand_?tracking/i);
    expect(patched).toMatch(/NoTitleBar">\s+<meta-data android:name="com\.oculus\.supportedDevices" android:value="quest3\|quest3s" \/>/);
    expect(patched).toMatch(/"LauncherActivity"\s+android:excludeFromRecents="true"\s+android:alwaysRetainTaskState/);
    // The tool already hides its data page from the recent apps. It must not say so twice.
    expect(patched.match(/excludeFromRecents/g)).toHaveLength(2);
  });

  it('stops when the tool writes something it does not know', () => {
    expect(() => patchGradle(GRADLE.replace('targetSdkVersion', 'targetSdk'))).toThrow(/targetSdkVersion: found 0/);
    expect(() => patchManifest(MANIFEST.replace('HAND_TRACKING', 'HANDS'))).toThrow(/hand tracking permission: found 0/);
    expect(() => patchManifest(MANIFEST.replace('"LauncherActivity"', '"MainActivity"'))).toThrow(/launch activity: found 0/);
    // Running it twice is a mistake as well: the second run would find nothing to change.
    expect(() => patchManifest(patchManifest(MANIFEST))).toThrow(/found 0/);
  });
});

describe('quest/twa-manifest.json', () => {
  const twa = json('../quest/twa-manifest.json');

  it('opens the headset page straight into VR and asks for nothing Atlas does not use', () => {
    expect(twa.packageId).toBe('com.companionintelligence.atlas.quest');
    expect(twa.isMetaQuest).toBe(true);
    expect(twa.horizonOSAppMode).toBe('immersive');
    expect(twa.enableMicrophone).toBe(false);
    expect(twa.enableXRScene).toBe(false);
    expect(twa.enableNotifications).toBe(false);
    expect(twa.applicationId).toBeUndefined();
  });

  it('registers the release certificate for the headset package on the hosted origin', () => {
    const links = json('../public/.well-known/assetlinks.json');
    expect(links).toContainEqual(expect.objectContaining({
      relation: expect.arrayContaining(['delegate_permission/common.handle_all_urls']),
      target: expect.objectContaining({
        package_name: twa.packageId, namespace: 'android_app',
        sha256_cert_fingerprints: expect.arrayContaining([expect.stringMatching(/^(?:[A-F0-9]{2}:){31}[A-F0-9]{2}$/)]),
      }),
    }));
  });

  it('agrees with the page and the manifest it wraps', () => {
    const headset = json('../public/headset/manifest.webmanifest');
    expect(twa.startUrl).toBe(headset.start_url);
    expect(twa.fullScopeUrl).toBe(`https://${twa.host}${headset.scope}`);
    expect(twa.webManifestUrl).toBe(`https://${twa.host}/headset/manifest.webmanifest`);
    expect(headset.icons.map((icon: { src: string }) => `https://${twa.host}${icon.src}`))
      .toEqual(expect.arrayContaining([twa.iconUrl, twa.maskableIconUrl]));
  });

  it('carries the version of the viewer', () => {
    expect(twa.appVersion).toBe(json('../package.json').version);
    expect(twa.appVersionCode).toBeGreaterThanOrEqual(10);
  });
});
