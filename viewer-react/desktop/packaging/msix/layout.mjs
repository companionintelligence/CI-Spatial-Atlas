#!/usr/bin/env node
// What goes into the Microsoft Store package (MSIX): its manifest, the app with its licences, and
// the icons. native-release.yml packs the folder with the Windows SDK's makeappx.
//
//   node packaging/msix/layout.mjs <x64|arm64>                          prints the manifest
//   node packaging/msix/layout.mjs <x64|arm64> <app .exe> <new folder>  fills the folder
//
// MSIX_IDENTITY_NAME, MSIX_PUBLISHER and MSIX_PUBLISHER_DISPLAY_NAME are the "Product identity"
// that Partner Center shows for the app. The Store refuses a package with any other.
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TAURI = fileURLToPath(new URL('../../src-tauri', import.meta.url));
const EXECUTABLE = 'companion-atlas-desktop.exe';

/** Every icon file and its size in pixels. Windows picks one by what follows the dot. */
export const ICONS = {
  StoreLogo: 50,
  'StoreLogo.scale-200': 100,
  'StoreLogo.scale-400': 200,
  Square150x150Logo: 150,
  'Square150x150Logo.scale-200': 300,
  'Square150x150Logo.scale-400': 600,
  Square44x44Logo: 44,
  'Square44x44Logo.scale-200': 88,
  // The taskbar and the title bar, on dark and on light. Without these Windows adds a frame.
  ...Object.fromEntries([16, 24, 32, 48, 256].flatMap((size) => ['unplated', 'lightunplated']
    .map((form) => [`Square44x44Logo.targetsize-${size}_altform-${form}`, size]))),
};

/** The Store takes four numbers. It keeps the last for itself, and the first can't be 0. */
export function packageVersion(version) {
  if (!/^[1-9]\d*\.\d+\.\d+$/.test(version)) {
    throw new Error(`The Microsoft Store takes versions from 1.0.0, and this app is ${version}.`);
  }
  return `${version}.0`;
}

function identity(env) {
  const names = ['MSIX_IDENTITY_NAME', 'MSIX_PUBLISHER', 'MSIX_PUBLISHER_DISPLAY_NAME'];
  const missing = names.filter((name) => !env[name]);
  if (missing.length) {
    throw new Error(`Set ${missing.join(', ')} to the app's product identity in Partner Center.`);
  }
  return names.map((name) => env[name]);
}

const xml = (text) => text.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

export function manifest(config, architecture, env) {
  if (!['x64', 'arm64'].includes(architecture)) throw new Error(`Name x64 or arm64, not ${architecture}.`);
  const [name, publisher, publisherName] = identity(env).map(xml);
  const { shortDescription, fileAssociations } = config.bundle;
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:uap3="http://schemas.microsoft.com/appx/manifest/uap/windows10/3"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap uap3 rescap">
  <Identity Name="${name}" Publisher="${publisher}" Version="${packageVersion(config.version)}" ProcessorArchitecture="${architecture}"/>
  <Properties>
    <DisplayName>${xml(config.productName)}</DisplayName>
    <PublisherDisplayName>${publisherName}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
  </Properties>
  <Resources>
    <Resource Language="en-us"/>
  </Resources>
  <Dependencies>
    <!-- Windows 11 always has WebView2, so the package brings none. -->
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.22000.0" MaxVersionTested="10.0.26100.0"/>
  </Dependencies>
  <Capabilities>
    <Capability Name="internetClient"/>
    <rescap:Capability Name="runFullTrust"/>
    <!-- A packaged app has to name this before Windows lets it ask for a position. Device capabilities come last. -->
    <DeviceCapability Name="location"/>
  </Capabilities>
  <Applications>
    <Application Id="Atlas" Executable="${EXECUTABLE}" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${xml(config.productName)}"
        Description="${xml(shortDescription)}"
        BackgroundColor="#041620"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png"/>
      <Extensions>
${fileAssociations.map(({ ext, description }) => `        <uap:Extension Category="windows.fileTypeAssociation">
          <uap3:FileTypeAssociation Name="${ext[0]}" Parameters="&quot;%1&quot;">
            <uap:DisplayName>${xml(description)}</uap:DisplayName>
            <uap:SupportedFileTypes>${ext.map((type) => `<uap:FileType>.${type}</uap:FileType>`).join('')}</uap:SupportedFileTypes>
          </uap3:FileTypeAssociation>
        </uap:Extension>`).join('\n')}
      </Extensions>
    </Application>
  </Applications>
</Package>
`;
}

function addIcons(folder) {
  const cli = createRequire(import.meta.url).resolve('@tauri-apps/cli/tauri.js');
  const source = path.join(TAURI, 'linux/companion-atlas-desktop.svg');
  const sizes = [...new Set(Object.values(ICONS))];
  const drawn = mkdtempSync(path.join(tmpdir(), 'atlas-msix-'));
  try {
    const run = spawnSync(process.execPath, [cli, 'icon', source, '--png', sizes.join(), '--output', drawn], { encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`tauri icon failed: ${run.stderr}`);
    mkdirSync(folder);
    for (const [name, size] of Object.entries(ICONS)) {
      copyFileSync(path.join(drawn, `${size}x${size}.png`), path.join(folder, `${name}.png`));
    }
  } finally {
    rmSync(drawn, { recursive: true, force: true });
  }
}

/** Fills a new folder. The licences go where the installers put them, beside the app. */
export function layout(config, architecture, env, app, folder) {
  const contents = manifest(config, architecture, env);
  mkdirSync(folder);
  writeFileSync(path.join(folder, 'AppxManifest.xml'), contents);
  copyFileSync(app, path.join(folder, EXECUTABLE));
  for (const [from, to] of Object.entries(config.bundle.resources)) {
    cpSync(path.resolve(TAURI, from), path.join(folder, to));
  }
  addIcons(path.join(folder, 'Assets'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [architecture, app, folder] = process.argv.slice(2);
  const config = JSON.parse(readFileSync(path.join(TAURI, 'tauri.conf.json'), 'utf8'));
  try {
    if (folder) layout(config, architecture, process.env, app, folder);
    else process.stdout.write(manifest(config, architecture, process.env));
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
