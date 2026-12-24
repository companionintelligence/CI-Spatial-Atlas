import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tauriDir = path.join(here, '../src-tauri');
const config = JSON.parse(await readFile(path.join(tauriDir, 'tauri.conf.json'), 'utf8'));
const pkg = JSON.parse(await readFile(path.join(here, '../package.json'), 'utf8'));
const capability = JSON.parse(await readFile(path.join(tauriDir, 'capabilities/default.json'), 'utf8'));
const cargoToml = await readFile(path.join(tauriDir, 'Cargo.toml'), 'utf8');
const cargoLock = await readFile(path.join(tauriDir, 'Cargo.lock'), 'utf8');
const mainRs = await readFile(path.join(tauriDir, 'src/main.rs'), 'utf8');
const menuRs = await readFile(path.join(tauriDir, 'src/menu.rs'), 'utf8');
const linuxConfig = JSON.parse(await readFile(path.join(tauriDir, 'tauri.linux.conf.json'), 'utf8'));
const appStoreConfig = JSON.parse(await readFile(path.join(tauriDir, 'tauri.appstore.conf.json'), 'utf8'));
const repoRoot = path.join(here, '../../..');
const licenseMd = await readFile(path.join(repoRoot, 'LICENSE.md'), 'utf8');
const rootPkg = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));

/** The version Cargo.lock records for a crate (the lock has one entry per crate here). */
function lockedVersion(name) {
  const match = new RegExp(`\\[\\[package\\]\\]\\r?\\nname = "${name}"\\r?\\nversion = "([^"]+)"`).exec(cargoLock);
  return match?.[1];
}

/** The exact version Cargo.toml pins a dependency to (`name = "=x"` or `{ version = "=x" }`). */
function pinnedVersion(name) {
  const match = new RegExp(`^${name} = (?:\\{ version = )?"=([^"]+)"`, 'm').exec(cargoToml);
  return match?.[1];
}

test('Atlas desktop bundles the viewer and starts the expected Vite server', () => {
  assert.equal(config.productName, 'Companion Atlas');
  assert.equal(config.build.devUrl, 'http://127.0.0.1:4174');
  assert.equal(path.basename(config.build.frontendDist), 'dist');
  assert.equal(config.build.serverUrl, undefined);
  assert.equal(pkg.devDependencies['@tauri-apps/cli'], '2.12.4');
});

// The system finds what a person keeps in the app by this name. Under another one, an update
// would open with an empty scrapbook. The phone apps have the same one.
test('Atlas desktop keeps its identifier', () => {
  assert.equal(config.identifier, 'com.companionintelligence.atlas');
  assert.equal(linuxConfig.identifier, undefined);
  assert.equal(appStoreConfig.identifier, undefined);
});

test('Atlas desktop opens inside a small laptop screen, and later where it was left', () => {
  const main = config.app.windows.find((window) => window.label === 'main');
  // 1366x768, less a title bar, a menu bar and a taskbar.
  assert.ok(main.width <= 1366 && main.height <= 768 - 100, `${main.width}x${main.height}`);
  assert.ok(main.minWidth <= 800 && main.minHeight <= 520);
  assert.equal(main.preventOverflow, true);
  assert.match(mainRs, /\.plugin\(tauri_plugin_window_state::Builder::new\(\)/);
});

test('Atlas desktop CSP supports Cesium WebAssembly, workers, and HTTPS services', () => {
  const csp = config.app.security.csp;
  assert.match(csp, /connect-src[^;]*https:/);
  assert.match(csp, /script-src[^;]*wasm-unsafe-eval/);
  // The prebuilt CesiumJS bundle (public/cesium/Cesium.js) evaluates a string as code while it
  // loads. Without 'unsafe-eval' it throws an EvalError, window.Cesium never exists, and the
  // window stays on "Loading Companion Atlas…" (seen on Windows with the 0.2.0 CI build).
  assert.match(csp, /script-src[^;]*'unsafe-eval'/);
  // Cesium's workers start from blob: URLs and importScripts() more blob: code, which
  // script-src governs (worker-src covers only starting the worker).
  assert.match(csp, /script-src[^;]*blob:/);
  assert.match(csp, /worker-src[^;]*blob:/);
  // Clips from the scrapbook, and from a Memory server.
  assert.match(csp, /media-src[^;]*blob:[^;]*https:/);
  // Vite writes files of less than 4 kB into the stylesheet. One of them is a part of Manrope.
  assert.match(csp, /font-src[^;]* data:/);
});

// Plain http leaves the app for two addresses, both on this computer: Tauri's own channel on
// Windows, which hands over opened files, and Ollama, which writes captions.
test('Atlas desktop CSP allows plain http only to this computer', () => {
  const plain = config.app.security.csp.match(/\bhttp:[^\s;]*/g);
  assert.deepEqual(plain, ['http://ipc.localhost', 'http://127.0.0.1:11434']);
  assert.match(config.app.security.csp, /connect-src[^;]* ipc: http:\/\/ipc\.localhost /);
});

// Tauri adds a nonce for each <style> element to style-src, and a page whose style-src has a
// nonce ignores 'unsafe-inline', which would drop the inline style attributes of the boot
// screen in viewer-react/index.html. Scripts keep Tauri's nonces and hashes.
test('Atlas desktop keeps inline styles allowed and lets Tauri harden scripts only', () => {
  assert.match(config.app.security.csp, /style-src[^;]*'unsafe-inline'/);
  assert.deepEqual(config.app.security.dangerousDisableAssetCspModification, ['style-src']);
});

test('Atlas desktop opens new-tab and off-site links in the system browser', () => {
  const main = config.app.windows.find((window) => window.label === 'main');
  // Built in main.rs instead, where the new-window and navigation handlers are attached.
  assert.equal(main.create, false);
  assert.match(mainRs, /const MAIN_WINDOW: &str = "main";/);
  // The plugin's click script would take target="_blank" links away from on_new_window
  // and send them to an IPC command the page isn't granted (and its CSP blocks).
  assert.match(mainRs, /tauri_plugin_opener::Builder::new\(\)\.open_js_links_on_click\(false\)\.build\(\)/);
  assert.match(mainRs, /\.on_new_window\(/);
  assert.match(mainRs, /\.on_navigation\(/);
  assert.match(mainRs, /NewWindowResponse::Deny/);
  // The page gets no commands of Tauri or a plugin: only the Rust handlers open links.
  assert.deepEqual(capability.permissions, []);
});

// Two copies would write over each other's scrapbook, so the second must stop before any other
// plugin starts. macOS never starts a second one.
test('Atlas desktop runs once', () => {
  const plugins = [...mainRs.matchAll(/\.plugin\((\w+)::/g)].map((match) => match[1]);
  assert.equal(plugins[0], 'tauri_plugin_single_instance');
});

// WKWebView drops a download that the app doesn't handle, and WebKitGTK gives up on a file name
// that is taken. The exports would do nothing.
test('Atlas desktop saves the exports on macOS and Linux', () => {
  assert.match(mainRs, /#\[cfg\(not\(windows\)\)\]\s+let window = window\.on_download\(downloads::handler\(\)\);/);
});

// The stores deliver updates themselves, and Apple refuses an app that points elsewhere for them.
test('Atlas desktop leaves updates to the store in a store build', () => {
  assert.match(cargoToml, /^\[features\]\r?\n(?:#.*\r?\n)*store = \[\]\r?$/m);
  const uses = menuRs.split(/\r?\n/).flatMap((line, at, lines) => (/\bRELEASES\b/.test(line) ? [lines[at - 1].trim()] : []));
  assert.equal(uses.length, 2);
  for (const before of uses) assert.equal(before, '#[cfg(not(feature = "store"))]');
});

// The system offers Atlas for these files, so the viewer has to be able to open them.
test('Atlas desktop registers and offers map files that the viewer opens', async () => {
  const detect = await readFile(path.join(repoRoot, 'viewer-react/src/interop/detectFormat.ts'), 'utf8');
  const accepted = /INTEROP_ACCEPT = '([^']+)'/.exec(detect)[1].split(',').filter((type) => type.startsWith('.'));
  const openedFilesRs = await readFile(path.join(tauriDir, 'src/opened_files.rs'), 'utf8');
  const offered = JSON.parse(/let types = (\[[^\]]+\])/.exec(openedFilesRs)[1]);
  assert.deepEqual(offered.map((type) => `.${type}`), accepted, 'File > Open on macOS');
  const registered = config.bundle.fileAssociations;
  assert.deepEqual(registered.flatMap(({ ext }) => ext), ['kml', 'kmz', 'gpx', 'geojson']);
  for (const { ext, mimeType, role } of registered) {
    for (const type of ext) assert.ok(accepted.includes(`.${type}`), type);
    assert.ok(mimeType, 'Linux finds the app by this');
    assert.equal(role, 'Viewer');
  }
});

// The viewer imports KML, KMZ, GeoJSON and story files dropped on the globe through HTML5 drag
// and drop (viewer-react/src/interop/useFileDrop.ts). Tauri's own drop handler takes file drops
// away from the page on Windows (WebView2), so the main window turns it off. main.rs builds the
// window from this config entry, which is what applies the setting.
test('Atlas desktop leaves file drops to the viewer', () => {
  const main = config.app.windows.find((window) => window.label === 'main');
  assert.equal(main.dragDropEnabled, false);
  assert.match(mainRs, /WebviewWindowBuilder::from_config\(app\.handle\(\), &config\)/);
  assert.doesNotMatch(mainRs, /WebviewWindowBuilder::new\(/);
});

// Cargo.toml once pinned tauri-build to a version that does not exist, and nothing noticed
// because the shell had never been built. Each exact pin must be the version Cargo.lock has.
test('desktop Cargo pins match the lockfile', () => {
  for (const name of ['tauri', 'tauri-build', 'tauri-plugin-opener', 'tauri-plugin-single-instance', 'tauri-plugin-window-state']) {
    assert.ok(pinnedVersion(name), `${name} is pinned to an exact version in Cargo.toml`);
    assert.equal(pinnedVersion(name), lockedVersion(name), `${name} in Cargo.toml and Cargo.lock`);
  }
});

// The release workflow names files after this version and checks the tag against it. The MSI
// format needs it numeric (major.minor.patch).
test('desktop version is the same in tauri.conf.json, Cargo and package.json', () => {
  assert.match(config.version, /^\d+\.\d+\.\d+$/);
  assert.equal(/^version = "([^"]+)"/m.exec(cargoToml)?.[1], config.version);
  assert.equal(lockedVersion('companion-atlas-desktop'), config.version);
  assert.equal(pkg.version, config.version);
});

// Each OS builds only its own formats from this list. No AppImage: it would bundle the LGPL
// WebKitGTK and GTK libraries, while a .deb or .rpm only depends on the system's copies.
test('desktop bundles Windows, macOS and Linux installers, without an AppImage', () => {
  assert.deepEqual([...config.bundle.targets].sort(), ['app', 'deb', 'dmg', 'msi', 'nsis', 'rpm']);
  assert.ok(!config.bundle.targets.includes('appimage'));
});

// Ad hoc: no certificate. A downloaded unsigned app on Apple silicon is reported as damaged;
// an ad-hoc signed one can be allowed in Privacy & Security.
test('desktop macOS app is ad-hoc signed', () => {
  assert.equal(config.bundle.macOS.signingIdentity, '-');
});

// Atlas needs WebKit from Safari 16.4, which macOS 13.3 was the first to have. On an older one it
// would open to a blank window, so the system refuses to open it there.
test('desktop macOS app names the oldest macOS that runs it', () => {
  assert.equal(config.bundle.macOS.minimumSystemVersion, '13.3');
});

// The sandbox takes away whatever this list leaves out: network.client is the maps, and
// files.user-selected is what a person opens or saves in a panel. Apple asks about each further one.
test('desktop Mac App Store build is sandboxed and has the store feature', async () => {
  assert.deepEqual(appStoreConfig.build.features, ['store']);
  assert.deepEqual(appStoreConfig.bundle.targets, ['app']);
  const { entitlements, infoPlist } = appStoreConfig.bundle.macOS;
  const allowed = await readFile(path.join(tauriDir, entitlements), 'utf8');
  assert.deepEqual([...allowed.matchAll(/<key>([^<]+)<\/key>\s*<true\/>/g)].map((match) => match[1]), [
    'com.apple.security.app-sandbox',
    'com.apple.security.files.user-selected.read-write',
    'com.apple.security.network.client',
  ]);
  assert.match(await readFile(path.join(tauriDir, infoPlist), 'utf8'), /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  assert.match(pkg.scripts['build:appstore'], /--config src-tauri\/tauri\.appstore\.conf\.json$/);
  assert.equal(config.bundle.macOS.entitlements, undefined, 'the build from GitHub has no sandbox');
});

// Software centres and the "Open with" menu know the app by these names, and each has to match.
test('desktop Linux packages name the same app in the menu entry and the metadata', async () => {
  const { deb, rpm } = linuxConfig.bundle.linux;
  const binary = /^name = "([^"]+)"/m.exec(cargoToml)[1];
  const metainfo = `/usr/share/metainfo/${config.identifier}.metainfo.xml`;
  const icon = `/usr/share/icons/hicolor/scalable/apps/${binary}.svg`;
  for (const linuxPackage of [deb, rpm]) {
    assert.deepEqual(Object.keys(linuxPackage.files), [metainfo, icon]);
    for (const file of [...Object.values(linuxPackage.files), linuxPackage.desktopTemplate]) {
      assert.ok(await readFile(path.join(tauriDir, file), 'utf8'), file);
    }
  }
  const about = await readFile(path.join(tauriDir, deb.files[metainfo]), 'utf8');
  assert.match(about, new RegExp(`<id>${config.identifier}</id>`));
  assert.match(about, new RegExp(`<launchable type="desktop-id">${linuxConfig.productName}\\.desktop</launchable>`));
  assert.match(about, new RegExp(`<binary>${binary}</binary>`));
  assert.ok(about.includes(`<summary>${config.bundle.shortDescription}</summary>`));
  for (const paragraph of config.bundle.longDescription.split('\n\n')) assert.ok(about.includes(`<p>${paragraph}</p>`), paragraph);
  const menuEntry = await readFile(path.join(tauriDir, deb.desktopTemplate), 'utf8');
  assert.match(menuEntry, /^Exec=\{\{exec\}\} %F$/m, 'an opened file reaches the app');
  assert.match(menuEntry, /^MimeType=\{\{mime_type\}\};$/m);
});

// Without a publisher, Tauri names the second part of the identifier ("companionintelligence") as
// the company in the Windows executable and as the installers' manufacturer. The copyright holder
// is the one in LICENSE.md's Required Notice, and the licence is the repository's.
test('desktop installers name the publisher, the copyright holder and the licence', () => {
  const holder = /^> Required Notice: (Copyright .+?) \(https?:\/\/[^)]+\)\r?$/m.exec(licenseMd)?.[1];
  assert.ok(holder, 'LICENSE.md has a Required Notice line');
  assert.equal(config.bundle.publisher, 'Companion Intelligence');
  assert.equal(config.bundle.copyright, holder);
  assert.equal(config.bundle.license, 'PolyForm-Noncommercial-1.0.0');
  assert.equal(config.bundle.license, rootPkg.license);
  // The address after the name becomes the maintainer of the Linux packages, which need one.
  assert.match(cargoToml, /^authors = \["Companion Intelligence <hello@ci\.computer>"\]\r?$/m);
  assert.match(cargoToml, /^license = "PolyForm-Noncommercial-1\.0\.0"\r?$/m);
});

test('desktop build generates all required platform icons', () => {
  // macOS draws its icons on a plate with room around it, so its file comes from a source of its own.
  assert.deepEqual(config.bundle.icon, ['icons/32x32.png', 'icons/128x128.png', 'icons/128x128@2x.png', 'icons/macos/icon.icns', 'icons/icon.ico']);
  assert.match(pkg.scripts.icons, /^tauri icon .* --output src-tauri\/icons && tauri icon .* --output src-tauri\/icons\/macos$/);
  for (const script of ['dev', 'build', 'build:debug']) {
    assert.match(pkg.scripts[script], /^npm run icons && /, `${script}: the crate does not compile without them`);
  }
});

// The licence of the app and the third-party notices go into every installer, in a licenses
// folder next to the executable (Contents/Resources/licenses on macOS). `npm run notices`
// writes them from the lockfiles before each build; Tauri fails the build if they are missing.
test('desktop installers carry the licence and the third-party notices', () => {
  assert.deepEqual(config.bundle.resources, {
    'notices/LICENSE.md': 'licenses/LICENSE.md',
    'notices/THIRD-PARTY-NOTICES.txt': 'licenses/THIRD-PARTY-NOTICES.txt',
  });
  assert.match(pkg.scripts.notices, /scripts\/third-party-notices\.mjs --scope web,desktop --out src-tauri\/notices$/);
  for (const script of ['dev', 'build', 'build:debug']) {
    assert.match(pkg.scripts[script], /npm run notices && tauri (dev|build)/, script);
  }
});
