# Companion Atlas desktop shell

Tauri 2 packages the Atlas viewer for macOS, Windows and Linux. It bundles the
built viewer and does not run a Companion Memory server.

The app opens the bundled trip, labelled "Sample journey", a map of your own,
and the map files and stories you give it. It does not offer Connect to Companion
Memory yet: a Memory answers a fixed list of app addresses, and this app's are
not on it (`viewer-react/src/memory/available.ts`). WebXR needs a browser or a
headset, so it is not available here either.

```sh
npm install                  # at the repository root, see its README
cd viewer-react/desktop
npm ci
npm run dev                  # the app, on the viewer's development server
npm run build                # this system's installers, in src-tauri/target/release/bundle
```

rustup fetches the Rust version in `src-tauri/rust-toolchain.toml` by itself.

Whatever `viewer-react/.env` holds is baked into a build and can be read back
out of it, so release builds use no keys or tokens at all. A local build made
with an `https:` address in `VITE_MEMORY_URL` loads that server's memories
instead of the sample, if the server's CORS settings accept the app's address
(`tauri://localhost` on macOS and Linux, `http://tauri.localhost` on Windows).
That has not been tried.

## What a build produces

| Platform | Built on | Files | Signing |
| --- | --- | --- | --- |
| Windows 10 and 11, x64 and ARM64 | `windows-latest`, `windows-11-arm` | NSIS installer (`.exe`) for one person, `.msi` for administrators | none; Azure Artifact Signing in a signed release |
| macOS 13.3 or later | `macos-latest` | one universal app and `.dmg` (Apple silicon and Intel): `npm run build -- --target universal-apple-darwin` | ad hoc (`bundle.macOS.signingIdentity` is `-`), not notarized; Developer ID and notarized in a signed release |
| Linux, x86_64 and ARM64 | an `ubuntu:22.04` container | `.deb` and `.rpm` | none |

`bundle.targets` lists these formats, and each system builds its own. The two
packages for the stores have [a section below](#store-packages).

- **macOS 13.3** is the first with the web engine of Safari 16.4, which the
  viewer needs.
- **Linux** packages need glibc 2.35 and WebKitGTK 4.1 (2.40 or later): Ubuntu
  22.04, Debian 12, and the Fedora and openSUSE releases that still get updates.
  Red Hat Enterprise Linux has no WebKitGTK 4.1. The container keeps the glibc
  version that low on a newer runner. There is no AppImage: it would bundle the
  LGPL WebKitGTK and GTK libraries, while the `.deb` and `.rpm` depend on the
  system's. Both recommend GStreamer's libav plug-in, for the H.264 video that
  phones record.

A Linux build needs the WebKitGTK development packages:

```sh
sudo apt-get install build-essential libwebkit2gtk-4.1-dev librsvg2-dev
```

Ad-hoc signing matters on Apple silicon: a downloaded app with no signature at
all is reported as damaged, while an ad-hoc signed one can be opened. The person
opens it once and closes the message, then goes to System Settings > Privacy &
Security and clicks Open Anyway. Since macOS 15 a Control-click no longer does
it.

`npm run build` first makes the icons and the notices, then `tauri build` builds
the web bundle and the app:

- `npm run icons` draws them from `viewer-react/public/icons/icon-512.png`, and
  the macOS ones, which need a rounded plate and a margin, from
  `src-tauri/macos/icon.svg`.
- `npm run notices` writes `LICENSE.md` and `THIRD-PARTY-NOTICES.txt` to
  `src-tauri/notices`, from the lockfiles (`scripts/third-party-notices.mjs` at
  the repository root, which needs `cargo`). `scripts/build-viewer.mjs` passes
  them on to the web build, so the About screen shows the same list. The
  installers put both files in a `licenses` folder: next to the executable on
  Windows, in `/usr/lib/companion-atlas/licenses` on Linux and in
  `Contents/Resources/licenses` on macOS.

## Identity

The identifier is `com.companionintelligence.atlas` on every channel, the same as
in the phone apps. The web view keeps what people make under that name, so
another one would open an empty app. That happened once: up to 0.3.3 it was
`computer.ci.atlas`. The installers go by the product name, which has not changed,
so the new app replaces such a version and starts empty. On Windows and Linux,
people who made a map there export it as story JSON before they install the new
app, and open that file in it. On a Mac the old version cannot save an export: it
has no handler for downloads. There they rename the old app before they copy the
new one to Applications, and keep it as long as they need that map.

## The window and the menus

The window opens at 1280 x 660, which fits a 1366 x 768 laptop, never smaller
than 800 x 520, and after that where it was left (`tauri-plugin-window-state`).

Only one copy runs. Two would write over each other's scrapbook, so on Windows
and Linux a second start brings the first one forward and hands it any files
(`tauri-plugin-single-instance`). macOS does this by itself.

`src-tauri/src/menu.rs` has the menus: a full menu bar on macOS, and Help on
Windows and Linux. Check for Updates opens the releases page in the browser. The
store builds leave it out, because the stores bring the updates.

## Links

Story links and map credits open in a new tab (`target="_blank"`). The shell
sends them, and any link that would navigate the window to another site, to
the system browser (`src-tauri/src/main.rs`). Only `http`, `https`, `mailto` and
`tel` links leave the app. The page itself can call one command,
`take_opened_file`, and none of Tauri's: its capability grants nothing.

## Saving files

Exports are ordinary downloads (`src-tauri/src/downloads.rs`):

- **Windows:** the web view saves them itself.
- **macOS:** the web view drops a download that the app does not handle. The app
  puts it in a temporary folder and then asks where to keep it. A save panel is
  also the only way out of the Mac App Store's sandbox.
- **Linux:** the file goes to the Downloads folder, under a name that is free,
  and the folder opens to show it.

## Opening files

The app offers to open KML, KMZ, GPX and GeoJSON files (`bundle.fileAssociations`
in `tauri.conf.json`). On macOS and Linux, and in the Microsoft Store package, it
only joins the apps that a person can choose. The `.exe` and `.msi` installers go
further: they register Atlas as the default app for these files without asking,
because `rank` in that file counts only on macOS.

A file can come from a double click, Open With, File > Open on macOS, or a name on
the command line. `src-tauri/src/opened_files.rs` keeps it until the page takes it
(`viewer-react/src/native/desktopShell.ts`). The page can only ask for the next
file. It never names a path. The app refuses files over 512 MB, which would take
more memory than the page has.

Files dropped on the globe go through HTML5 drag and drop. Tauri's own file-drop
handler would take those drops away from the page on Windows, so the main window
sets `dragDropEnabled: false` in `tauri.conf.json`. `main.rs` builds the window
from that entry, which is what applies the setting.

## Content Security Policy

`tauri.conf.json` sets the CSP. Tauri adds nonces and hashes to it at build
time; `dangerousDisableAssetCspModification` keeps it from doing so for
`style-src`, because a nonce there would make the WebView ignore
`'unsafe-inline'` and drop the inline styles of the boot screen in
`viewer-react/index.html`. Scripts still get Tauri's nonces and hashes.

`script-src` allows `'unsafe-eval'`: the prebuilt CesiumJS bundle
(`public/cesium/Cesium.js`) evaluates a string as code while it loads. Without it
the bundle throws an `EvalError`, `window.Cesium` is never defined, and the
window stays on "Loading Companion Atlas…". It also allows `blob:`: Cesium's
workers start from `blob:` URLs and load more `blob:` code with `importScripts`,
which `script-src` governs, and without them the globe's surface never draws.
Scripts still come only from the app itself (`'self'`) or the blobs it makes.

Maps and data come over `https:`. Plain `http:` reaches only this computer, for
photo captions by [Ollama](https://ollama.com) at `http://127.0.0.1:11434`; on
macOS `src-tauri/Info.plist` allows it too. Ollama answers the app on macOS and
Linux by default. On Windows it refuses until the environment variable
`OLLAMA_ORIGINS` is set to `http://tauri.localhost` and Ollama has been restarted.
The caption editor names the setting when it gets no answer.

## Store packages

**Mac App Store.** `npm run build:appstore` builds the app with
`src-tauri/tauri.appstore.conf.json`: in the sandbox, with network access and the
files a person picks, and without Check for Updates. Its ad-hoc signature is
enough to try the sandboxed app on the Mac that built it. `native-release.yml`
makes the signed `.pkg` with `mac_app_store=true` and `sign=true`, and
`mac_app_store_upload=true` also sends it to App Store Connect.

**Microsoft Store.** `packaging/msix/layout.mjs` puts together what goes into the
MSIX: its manifest, the app, the licences and the icons. `native-release.yml`
packs it for x64 and ARM64 with `microsoft_store=true`, installs it on the
runner and starts it once. Three things to know:

- The identity comes from the app's Product identity page in Partner Center,
  through the repository variables `MSIX_IDENTITY_NAME`, `MSIX_PUBLISHER` and
  `MSIX_PUBLISHER_DISPLAY_NAME`. Without them there is no package.
- The Store takes versions from 1.0.0.
- It needs Windows 11, which always has WebView2. The installers cover Windows 10.

## Releases

[`desktop-build.yml`](../../.github/workflows/desktop-build.yml) builds every
platform as workflow artifacts (manual dispatch). Pre-releases for download
come from
[`native-release.yml`](../../.github/workflows/native-release.yml), which builds
the same installers and the Android APK from one commit and, run with
`publish=true`, publishes them on the repository's Releases page with the licence
files and `SHA256SUMS.txt`. Without it the files stay on the run. The
version is in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and
`package.json`; keep the three equal, as `npm run test:native` checks.

With `sign=true`, which works only from `main` (secrets listed at the top of the
workflow):

- **Windows:** the app executable is signed with Azure Artifact Signing, the
  installers are built around the signed executable (`tauri bundle
  --no-binary-patching`) and then signed themselves. The uninstaller that NSIS
  writes is not signed: that would take giving the job that builds the installers
  the right to sign.
- **macOS:** the app is re-signed with a Developer ID Application certificate and
  the hardened runtime, notarized and stapled, and put in a new `.dmg` that is
  signed, notarized and stapled too. The signing job warns when the certificate
  is not from Apple's G2 Developer ID intermediate.
- **Linux:** the packages are not signed.

The signing jobs check nothing out, and the desktop build and packaging jobs get
no signing secret. Files from a run without signing end in `_unsigned` (Windows and macOS).

## Checks

```sh
npm run test:native                                  # the configs, the workflow and the notices
npm run icons && npm run notices                     # the crate does not compile without them
cd src-tauri
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings   # and once more with --features store
```

These say little about the app on a real computer. Before a release, try there:
the globe and its imagery, a story link, an export, opening a file with a double
click while the app is closed and while it is open, a second start, and where
the window comes back. The one such check on record is 0.2.0 on a Windows 11 PC
(Intel UHD Graphics): the globe, the sample journey and the links worked. What
came later has not been tried on Windows, and nothing has on Linux.

### glib

`Cargo.lock` has glib 0.18.5, the last one for the GTK 3 bindings that Tauri uses
on Linux. Its `VariantStrIter` can crash
([gtk-rs-core#1343](https://github.com/gtk-rs/gtk-rs-core/pull/1343)). None of the
other crates in the lockfile use it, so there is no patched copy here. Look again
when the Linux crates change: search their sources for `VariantStrIter` and
`array_iter_str`.
