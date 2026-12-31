import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (file) => readFile(path.join(here, '..', file), 'utf8');
const config = await read('capacitor.config.ts');
const versionConfig = await read('ios/version.xcconfig');
const appGradle = await read('android/app/build.gradle');
const pkg = JSON.parse(await read('package.json'));
const plist = await read('ios/App/App/Info.plist');
const manifest = await read('android/app/src/main/AndroidManifest.xml');
const activity = await read('android/app/src/main/java/com/companionintelligence/atlas/MainActivity.java');
const controller = await read('ios/App/App/AtlasViewController.swift');

test('Atlas mobile bundles the viewer and uses its stable app identifier', () => {
  assert.match(config, /appId:\s*'com\.companionintelligence\.atlas'/);
  assert.match(config, /appName:\s*'Companion Atlas'/);
  assert.match(config, /webDir:\s*'\.\.\/dist'/);
  assert.doesNotMatch(config, /server:\s*\{[^}]*url:/s);
});

test('Android applies insets from the first frame and keeps the legacy status bar on iOS only', async () => {
  assert.match(await read('../index.html'), /name="viewport"[^>]*viewport-fit=cover/);
  assert.match(config, /SystemBars:\s*\{[^}]*initialViewportFitValueHint:\s*'cover'[^}]*insetsHandling:\s*'css'/);
  assert.match(manifest, /android:windowSoftInputMode="adjustResize"/);
  assert.match(activity, /WindowCompat.setDecorFitsSystemWindows\(getWindow\(\), false\)/);
  const theme = await read('android/app/src/main/res/values/styles.xml');
  for (const bar of ['statusBarColor', 'navigationBarColor']) {
    assert.ok(theme.includes('name="android:' + bar + '">@android:color/transparent</item>'));
  }

  // Check both the source list and generated Gradle files. Sync must preserve the other plugins.
  const include = /android:\s*\{[\s\S]*?includePlugins:\s*\[([\s\S]*?)\]/.exec(config)?.[1] ?? '';
  const plugins = [...include.matchAll(/'@capacitor\/([^']+)'/g)].map(([, name]) => name);
  assert.deepEqual(plugins, ['browser', 'geolocation', 'local-notifications', 'splash-screen']);
  for (const gradle of ['android/capacitor.settings.gradle', 'android/app/capacitor.build.gradle']) {
    const source = await read(gradle);
    for (const name of plugins) assert.ok(source.includes("':capacitor-" + name + "'"), name);
    assert.doesNotMatch(source, /capacitor-status-bar/);
  }
  assert.match(await read('ios/App/CapApp-SPM/Package.swift'), /CapacitorStatusBar/);
});

test('Atlas mobile keeps map and Memory services on HTTPS', () => {
  assert.match(config, /androidScheme:\s*'https'/);
  assert.doesNotMatch(config, /allowMixedContent:\s*true/);
  assert.match(config, /zoomEnabled:\s*true/);
});

// Capacitor's four packages belong together, and `cap sync` writes their version into the iPhone project.
test('Both apps are built with one version of Capacitor', async () => {
  const { packages } = JSON.parse(await read('package-lock.json'));
  const version = (name) => packages[`node_modules/@capacitor/${name}`].version;
  const resolved = JSON.parse(await read('ios/App/App.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved'));
  for (const name of ['android', 'cli', 'core']) assert.equal(version(name), version('ios'), `@capacitor/${name}`);
  assert.match(await read('ios/App/CapApp-SPM/Package.swift'), new RegExp(`capacitor-swift-pm\\.git", exact: "${version('ios')}"`));
  assert.equal(resolved.pins.find((pin) => pin.identity === 'capacitor-swift-pm').state.version, version('ios'));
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

// Every build carries the app's licence and the third-party notices. They are generated, from the
// lockfiles, the Swift packages and Gradle's resolved libraries, not committed.
test('Atlas mobile writes the licence notices for each app', async () => {
  const notices = (scope, out) => `node ../../scripts/third-party-notices.mjs --scope ${scope} --out ${out}`;
  assert.equal(pkg.scripts['notices:ios'], notices('web,ios', 'notices/ios'));
  assert.equal(pkg.scripts['notices:android'], notices('web,android --gradle android', 'notices/android'));
  assert.match(await read('.gitignore'), /^notices\/\r?$/m);
});

const swiftOffers = (plugin, method) => assert.ok(plugin.includes(`CAPPluginMethod(name: "${method}"`), `iOS: ${method}`);
const javaOffers = (plugin, method) =>
  assert.match(plugin, new RegExp(`@PluginMethod\\s+public void ${method}\\(PluginCall`), `Android: ${method}`);

test('iOS scene hints use a bounded thumbnail and retry failed Vision requests locally', async () => {
  const swift = await read('ios/App/App/AtlasShellPlugin.swift');
  swiftOffers(swift, 'classifyPhoto');
  const hints = swift.slice(swift.indexOf('private enum AtlasPhotoHints'));
  assert.match(hints, /data\.count <= maxBytes/);
  assert.match(hints, /image\.width == width, image\.height == height/);
  assert.match(hints, /classifyFrame\(cpuOnly: false\)[\s\S]*catch[\s\S]*classifyFrame\(cpuOnly: true\)/);
  assert.match(hints, /setComputeDevice\(device, for: \.main\)/);
  assert.match(hints, /result\.confidence >= 0\.70, let scene = scenes\[result\.identifier\]/);
  assert.doesNotMatch(hints, /URLSession|https?:|FileManager/);
});

// The viewer calls the app through names only: a method or event that one platform lacks fails
// on a phone and nowhere else.
test('Both apps offer every AtlasShell method and event the viewer uses', async () => {
  const viewer = await read('../src/native/atlasShell.ts') + await read('../src/native/keptData.ts');
  const swift = await read('ios/App/App/AtlasShellPlugin.swift');
  const java = await read('android/app/src/main/java/com/companionintelligence/atlas/AtlasShellPlugin.java');

  const calls = new Set([...viewer.matchAll(/\b(?:app|copies\(\)\?)\.(\w+)\(/g)].map((m) => m[1]).filter((m) => m !== 'addListener'));
  const events = new Set([...viewer.matchAll(/app\.addListener\('(\w+)'/g)].map((m) => m[1]));
  assert.deepEqual([...calls].sort(), ['forget', 'keep', 'kept', 'leave', 'readKept', 'save', 'setBack', 'share']);
  assert.deepEqual([...events].sort(), ['back', 'fileOpened']);

  for (const method of calls) javaOffers(java, method);
  for (const event of events) assert.ok(java.includes(`notifyListeners("${event}"`), `Android never sends ${event}`);
  // iOS has no back gesture for an app to answer, so nothing there asks to leave or about back.
  for (const method of calls) if (!['leave', 'setBack'].includes(method)) swiftOffers(swift, method);
  assert.ok(swift.includes('notifyListeners("fileOpened"'));

  assert.match(controller, /registerPluginInstance\(AtlasShellPlugin\(\)\)/);
  assert.match(await read('ios/App/App/SceneDelegate.swift'), /rootViewController = AtlasViewController\(\)/);
  assert.match(activity, /registerPlugin\(AtlasShellPlugin\.class\);[\s\S]+super\.onCreate/);
});

test('Both apps keep a sign-in with their own plugin, under the name the viewer asks for', async () => {
  const viewer = await read('../src/memory/nativeKeychain.ts');
  const swift = await read('ios/App/App/AtlasKeychainPlugin.swift');
  const java = await read('android/app/src/main/java/com/companionintelligence/atlas/AtlasKeychainPlugin.java');

  const name = /nativePlugin<SecureStorage>\('(\w+)'\)/.exec(viewer)?.[1];
  assert.ok(swift.includes(`jsName = "${name}"`));
  assert.ok(java.includes(`@CapacitorPlugin(name = "${name}")`));
  for (const method of ['get', 'set', 'remove']) {
    swiftOffers(swift, method);
    javaOffers(java, method);
  }
  // What readSecret takes for an empty key. Anything else counts as a sign-in it could not open.
  for (const plugin of [swift, java]) assert.ok(plugin.includes('reject("Item with given key does not exist")'));

  assert.match(controller, /registerPluginInstance\(AtlasKeychainPlugin\(\)\)/);
  assert.match(activity, /registerPlugin\(AtlasKeychainPlugin\.class\);[\s\S]+super\.onCreate/);
});

// After "does not exist" the viewer starts signed out. After any other error it goes on asking.
test('Android gives up a sign-in only when nothing can open it again, and deletes none', async () => {
  const java = await read('android/app/src/main/java/com/companionintelligence/atlas/AtlasKeychainPlugin.java');
  const get = java.slice(java.indexOf('public void get('), java.indexOf('public void set('));
  const answers = [...get.matchAll(/catch \(([^)]+) e\) \{[^}]*?call\.reject\("([^"]+)"/g)].map(([, errors, answer]) => [errors, answer]);
  assert.deepEqual(answers, [
    ['AEADBadTagException | KeyPermanentlyInvalidatedException', 'Item with given key does not exist'],
    ['GeneralSecurityException | IOException | RuntimeException', 'The Keystore couldn’t open the saved value.'],
  ]);
  assert.match(get, /if \(key == null\) throw new KeyPermanentlyInvalidatedException\(\)/);
  // A new key replaces the old one, and with it goes every value that was saved.
  assert.doesNotMatch(get, /\bkey\(\)|generateKey|\.edit\(\)/);
});

// Capacitor gives a new intent to the page there is, and one whose process has ended opens nothing.
test('Android keeps what another app opens for the next page when this one is gone', () => {
  assert.match(activity, /void onNewIntent\(Intent intent\) \{[^}]*if \(webViewGone\) waiting = intent;\s+else super\.onNewIntent\(intent\);/);
  assert.match(activity, /private static Intent waiting;/, 'it has to outlive the activity');
  assert.match(activity, /if \(savedInstanceState != null\) setIntent\(waiting == null \? [^:]+ : waiting\);\s+waiting = null;[\s\S]+super\.onCreate/);
});

// The save screen also offers the files that are there, to write over.
test('Android never deletes a file of the person’s own after a save that failed', async () => {
  const java = await read('android/app/src/main/java/com/companionintelligence/atlas/AtlasShellPlugin.java');
  const write = java.slice(java.indexOf('private void write('), java.indexOf('private void copy('));
  assert.deepEqual([...write.matchAll(/(.*)discard\(file\);/g)].map((m) => m[1].trim()), ['if (isEmpty(file))', 'if (made)']);
  // Asked first, because a copy that stops half-way changes the size.
  assert.match(write, /made = isEmpty\(file\);[\s\S]+copy\(waiting, file\);/);
  assert.match(java, /!row\.isNull\(0\) && row\.getLong\(0\) == 0/, 'an unknown size reads as 0');
});

test('Deleting everything on the device takes the files on their way in or out as well', async () => {
  const java = await read('android/app/src/main/java/com/companionintelligence/atlas/AtlasShellPlugin.java');
  assert.match(java, /waiting = new File\(exports\(\), /);
  assert.match(java, /void forget\(PluginCall call\) \{[^}]*name == null && !delete\(exports\(\), null\)/);
  const swift = await read('ios/App/App/AtlasShellPlugin.swift');
  assert.match(swift, /let folder = passing\./);
  assert.match(swift, /func deleteCopies\([\s\S]+?getString\("name"\) == nil \? \[copies, self\.passing\]/);
});

test('Both apps are offered for the map files Atlas imports', () => {
  // iOS knows GeoJSON from version 18 on, and the other three from the app that declares them.
  const declared = plist.slice(plist.indexOf('<key>UTImportedTypeDeclarations</key>'));
  for (const type of ['com.google.earth.kml', 'com.google.earth.kmz', 'com.topografix.gpx', 'public.geojson']) {
    assert.equal(plist.split(`<string>${type}</string>`).length - 1, 2, `${type}: opened and declared`);
    assert.ok(declared.includes(`<string>${type}</string>`), `${type}: declared`);
  }
  const filters = (type) => manifest.split(`android:mimeType="${type}"`).length - 1;
  for (const type of ['application/vnd.google-earth.kml+xml', 'application/vnd.google-earth.kmz', 'application/gpx+xml', 'application/geo+json']) {
    assert.equal(filters(type), 2, `${type}: opened and shared`);
  }
  for (const type of ['application/octet-stream', 'application/json', 'application/xml', 'text/xml']) {
    assert.equal(filters(type), 1, `${type}: shared, and not offered for every file that is opened`);
  }
});

// color-mix() needs Safari 16.2 and Chrome 111. An older one draws panels with no background.
test('Atlas mobile runs only where the interface can be drawn', async () => {
  const project = await read('ios/App/App.xcodeproj/project.pbxproj');
  const targets = [...project.matchAll(/IPHONEOS_DEPLOYMENT_TARGET = ([\d.]+);/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(targets)], ['16.4']);
  assert.match(config, /minWebViewVersion: 111\b/);

  // Android only. As Capacitor's error page it would also show on an iPhone, after any failed load.
  assert.doesNotMatch(config, /^\s*errorPath:/m);
  const page = /file:\/\/\/android_asset\/([\w-]+\.html)/.exec(activity)?.[1];
  assert.doesNotMatch(await read(`android/app/src/main/assets/${page}`), /<script|<link|\bsrc=/, 'it has to work alone');
});

test('The iPhone app asks only for what Atlas does', async () => {
  const asks = [...plist.matchAll(/<key>(NS\w+UsageDescription)<\/key>\s*<string>[^<]+<\/string>/g)].map((m) => m[1]);
  assert.deepEqual(asks.sort(), [
    'NSLocationAlwaysAndWhenInUseUsageDescription',
    'NSLocationWhenInUseUsageDescription',
    'NSPhotoLibraryAddUsageDescription', // iOS offers to save a picture that is pressed for long
  ]);
  // iOS ends an app that opens the camera without a text for it, so the file picker must not offer it.
  const accept = /INTEROP_ACCEPT = '([^']+)'/.exec(await read('../src/interop/detectFormat.ts'))?.[1];
  assert.doesNotMatch(accept ?? '*/*', /image|video|audio|\*\/\*/);
});

// "Show my location" takes the map there, so whoever serves the map can tell the area.
test('The iPhone’s question about location names the map service', () => {
  const texts = [...plist.matchAll(/<key>NSLocation\w+<\/key>\s*<string>([^<]+)</g)].map((m) => m[1]);
  assert.equal(texts.length, 2);
  for (const text of texts) assert.match(text, /area around you from its map service/);
});

test('The privacy manifest lists what can leave the device, and nothing else', async () => {
  const privacy = await read('ios/App/App/PrivacyInfo.xcprivacy');
  const collected = [...privacy.matchAll(
    /<string>NSPrivacyCollectedDataType(\w+)<\/string>\s*<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<(\w+)\/>\s*<key>NSPrivacyCollectedDataTypeTracking<\/key>\s*<(\w+)\/>/g,
  )].map(([, type, linked, tracking]) => [type, linked, tracking].join(' '));
  assert.deepEqual(collected.sort(), [
    'EmailAddress true false',
    'Name true false',
    'OtherUserContent true false',
    'PhotosorVideos true false',
    'PreciseLocation true false',
    'SearchHistory false false',
    'UserID true false',
  ]);
  assert.equal(privacy.split('<key>NSPrivacyCollectedDataType</key>').length - 1, collected.length);
  assert.match(privacy, /<key>NSPrivacyAccessedAPITypes<\/key>\s*<array\/>/);
});

test('Android copies nothing of the app into a backup or to a new phone', async () => {
  for (const setting of ['allowBackup="false"', 'fullBackupContent="false"', 'dataExtractionRules="@xml/data_extraction_rules"']) {
    assert.ok(manifest.includes(`android:${setting}`), setting);
  }
  const rules = await read('android/app/src/main/res/xml/data_extraction_rules.xml');
  for (const section of ['cloud-backup', 'device-transfer']) {
    const excluded = [...rules.slice(rules.indexOf(`<${section}>`), rules.indexOf(`</${section}>`))
      .matchAll(/<exclude domain="(\w+)" path="\." \/>/g)].map((m) => m[1]);
    assert.deepEqual(excluded.sort(), ['database', 'device_database', 'device_file', 'device_root', 'device_sharedpref',
      'external', 'file', 'root', 'sharedpref'], section);
  }
});

// Starting the activity again loads the globe again, and what was open is gone.
test('Android keeps the page through a new window, text size or input', () => {
  const kept = /android:configChanges="([^"]+)"/.exec(manifest)?.[1].split('|') ?? [];
  for (const change of ['colorMode', 'density', 'fontScale', 'fontWeightAdjustment', 'keyboard', 'keyboardHidden',
    'layoutDirection', 'locale', 'navigation', 'orientation', 'screenLayout', 'screenSize', 'smallestScreenSize',
    'touchscreen', 'uiMode']) assert.ok(kept.includes(change), change);
});

// Gradle takes every device that is attached when none is named, and afterwards removes the app there with its data.
test('The Android tests run only on a device that was named', async () => {
  assert.match(appGradle, /hasTask\(':app:connectedDebugAndroidTest'\) && !System\.getenv\('ANDROID_SERIAL'\)\) \{\s+throw /);
  const commands = (await read('README.md')).match(/`[^`\n]*\bconnected\w*Test\b[^`\n]*`/g) ?? [];
  assert.ok(commands.length > 0);
  for (const command of commands) assert.match(command, /ANDROID_SERIAL ?= ?'?emulator-/);
});

// The web view starts with the phone's text size, however little room there is, and hears of no change.
test('Android fits the text size to the window, at the start and after every change', () => {
  assert.match(activity, /super\.onCreate\(savedInstanceState\);\s+matchTextSize\(getResources\(\)\.getConfiguration\(\)\);/);
  assert.match(activity, /super\.onConfigurationChanged\((\w+)\);\s+matchTextSize\(\1\);/);
  assert.match(activity, /setTextZoom\(Math\.min\(Math\.round\(phone\.fontScale \* 100\), room\)\)/);
});

test('Android shows alerts with the Atlas mark, and asks for nothing alarms would need', async () => {
  for (const permission of ['SCHEDULE_EXACT_ALARM', 'RECEIVE_BOOT_COMPLETED', 'WAKE_LOCK']) {
    assert.match(manifest, new RegExp(`android\\.permission\\.${permission}" tools:node="remove"`));
  }
  // The release build drops what no code names, and this is named in the configuration alone.
  const icon = /smallIcon: '(\w+)'/.exec(config)?.[1];
  assert.match(await read(`android/app/src/main/res/drawable/${icon}.xml`), /<vector/);
  assert.ok((await read('android/app/src/main/res/raw/keep.xml')).includes(`"@drawable/${icon}"`));
});
