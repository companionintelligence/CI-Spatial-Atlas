// What native-release.yml does with the Mac App Store's keys, and which branch it signs from,
// checked by running the workflow's own step text with the system's tools stubbed. Nothing is signed
// or sent. scripts/ci/release-workflows.test.mjs does the same for the other signing steps.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// Git writes CRLF on the Windows runners.
const workflow = (name) => readFileSync(path.join(repoRoot, '.github/workflows', name), 'utf8').replaceAll('\r\n', '\n');
// The stand-in tools below are shell scripts.
const skip = process.platform === 'win32';

const made = [];
after(() => made.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

/** The `run: |` script of the one step called `name`, and the names in its `env:`. */
function step(name) {
  const [, ...found] = workflow('native-release.yml').split(`\n      - name: ${name}\n`);
  assert.equal(found.length, 1, `one step called "${name}"`);
  const [text] = found[0].split(/\n {6}\S/);
  const block = (key) => new RegExp(`^ {8}${key}:.*\\n((?: {10}.*\\n?|\\n)+)`, 'm').exec(text)[1];
  return {
    script: block('run').replace(/^ {10}/gm, ''),
    names: [...block('env').matchAll(/^ {10}(\w+):/gm)].map((match) => match[1]),
  };
}

test('the release signs, publishes and uploads only from main', { skip }, () => {
  const { script, names } = step('Sign and publish only from main');
  assert.deepEqual(names, ['FROM_MAIN']);
  const status = (FROM_MAIN, GITHUB_REF) => spawnSync('bash', ['-c', script], { env: { PATH: process.env.PATH, FROM_MAIN, GITHUB_REF } }).status;
  assert.equal(status('true', 'refs/heads/main'), 0);
  assert.equal(status('false', 'refs/heads/feat/x'), 0, 'a dry run from a branch');
  for (const ref of ['refs/heads/feat/main', 'refs/heads/main-2', 'refs/tags/main']) assert.equal(status('true', ref), 1, ref);

  const text = workflow('native-release.yml');
  assert.match(text, /\n {10}FROM_MAIN: \$\{\{ inputs\.sign \|\| inputs\.publish \|\| inputs\.mac_app_store_upload \}\}\n/);
  // It comes first, so nothing is checked out, built or read before it.
  assert.equal(text.split('\n').find((line) => /^ {6}- /.test(line)), '      - name: Sign and publish only from main');
});

const SECRETS = {
  APPLE_TEAM_ID: 'ABCDE12345',
  APP_CERTIFICATE: 'secret-app-p12',
  APP_CERTIFICATE_PASSWORD: 'secret-app-password',
  INSTALLER_CERTIFICATE: 'secret-installer-p12',
  INSTALLER_CERTIFICATE_PASSWORD: 'secret-installer-password',
  PROVISIONING_PROFILE: 'secret-profile',
};

/** Runs the keychain step. Each tool notes its environment and arguments, then does what `tools` says. */
function setUpKeychain({ profileFor }) {
  const folder = mkdtempSync(path.join(tmpdir(), 'atlas-release-'));
  made.push(folder);
  const at = (name) => path.join(folder, name);
  mkdirSync(at('bin'));
  mkdirSync(at('temp'));
  const tools = {
    awk: 'exec /usr/bin/awk "$@"',
    base64: 'cat',
    plutil: `echo '${profileFor}'`,
    rm: 'exec /bin/rm "$@"',
    security: `case "$1" in
  import) cat "$2" >>"${at('p12')}" ;;
  cms) cat "$4" >"${at('profile')}" ;;
  find-identity) cat <<'IDENTITIES'
  1) 0123456789abcdef0123456789abcdef01234567 "Apple Distribution: Example Holder (ABCDE12345)"
  2) 89ABCDEF0123456789ABCDEF0123456789ABCDEF "3rd Party Mac Developer Installer: Example Holder (ABCDE12345)"
     2 valid identities found
IDENTITIES
  ;;
esac`,
    uuidgen: 'echo 00000000-0000-0000-0000-000000000000',
  };
  for (const [name, body] of Object.entries(tools)) {
    writeFileSync(at(`bin/${name}`), `#!/bin/bash\n/usr/bin/env >>"${at(`${name}.env`)}"\necho "$*" >>"${at(`${name}.args`)}"\n${body}\n`);
    chmodSync(at(`bin/${name}`), 0o755);
  }
  const { script, names } = step('Set up the App Store keychain');
  assert.deepEqual(names, Object.keys(SECRETS), 'the step has the secrets this test covers');
  const result = spawnSync('bash', ['-c', script], {
    cwd: folder,
    encoding: 'utf8',
    env: {
      ...SECRETS,
      PATH: `${at('bin')}:${process.env.PATH}`,
      RUNNER_TEMP: at('temp'),
      GITHUB_ENV: at('github-env'),
      IDENTIFIER: 'com.companionintelligence.atlas',
    },
  });
  return { ...result, tools: Object.keys(tools), at, read: (name) => readFileSync(at(name), 'utf8') };
}

test('the App Store keychain step starts no tool with a secret in its environment', { skip }, () => {
  const run = setUpKeychain({ profileFor: 'ABCDE12345.com.companionintelligence.atlas' });
  assert.equal(run.status, 0, run.stderr);
  for (const tool of run.tools) {
    const seen = run.read(`${tool}.env`);
    for (const [name, value] of Object.entries(SECRETS)) {
      assert.ok(!seen.includes(`${name}=`) && !seen.includes(value), `${tool} was started with ${name}`);
    }
  }
  // The values still reach the commands that need them, and only a hash and names go on.
  assert.equal(run.read('p12'), SECRETS.APP_CERTIFICATE + SECRETS.INSTALLER_CERTIFICATE);
  assert.equal(run.read('profile'), SECRETS.PROVISIONING_PROFILE);
  assert.match(run.read('security.args'), /^import \S+ -k \S+ -P secret-app-password -T \/usr\/bin\/codesign$/m);
  assert.match(run.read('security.args'), /^import \S+ -k \S+ -P secret-installer-password -T \/usr\/bin\/productbuild$/m);
  assert.deepEqual(run.read('github-env').trim().split('\n'), [
    'TEAM_ID=ABCDE12345',
    'APP_IDENTITY=0123456789ABCDEF0123456789ABCDEF01234567',
    'INSTALLER_IDENTITY=3rd Party Mac Developer Installer: Example Holder (ABCDE12345)',
    `SIGNING_KEYCHAIN=${run.at('temp/app-store.keychain-db')}`,
  ]);
  // This log is public: the holder's name is masked before anything can print it.
  assert.equal(run.stdout.replace(/^::add-mask::.*$/gm, '').trim(), '');
  assert.match(run.stdout, /^::add-mask::Example Holder$/m);
});

test('the App Store keychain step refuses a profile for another app or team', { skip }, () => {
  for (const profileFor of ['ABCDE12345.com.companionintelligence.other', 'ZZZZZ99999.com.companionintelligence.atlas']) {
    const run = setUpKeychain({ profileFor });
    assert.equal(run.status, 1);
    assert.match(run.stdout, /::error::MACOS_PROVISIONING_PROFILE_BASE64 is not a Mac profile for com\.companionintelligence\.atlas/);
    assert.ok(!existsSync(run.at('github-env')));
  }
});

// A checkout and a release build then compile alike. The file is what `cargo` reads by itself.
test('the desktop workflows build with the Rust version of the project', () => {
  const toolchain = readFileSync(path.join(repoRoot, 'viewer-react/desktop/src-tauri/rust-toolchain.toml'), 'utf8');
  const [, channel] = /^channel = "([^"]+)"/m.exec(toolchain);
  for (const name of ['native-release.yml', 'desktop-build.yml']) {
    assert.match(workflow(name), new RegExp(`\\n  RUST_VERSION: '${channel.replaceAll('.', '\\.')}'\\n`), name);
  }
});
