// The shell and Python helpers the release workflows run: which secrets sign and upload, which
// version a mobile release builds, and which provisioning profile may sign it.
// Run with `npm run test:ci`. TEST_BASH=/bin/bash runs the shell helpers under that shell.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const bash = process.env.TEST_BASH || 'bash';

/** Runs a helper with a clean environment: nothing of a CI job's own outputs or summary. */
function run(command, args, env = {}) {
  return spawnSync(command, args, { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
}

const IOS = [
  'iOS', 'IOS_DIST_CERT_P12_BASE64', 'IOS_DIST_CERT_PASSWORD', 'IOS_PROVISIONING_PROFILE_BASE64',
  '--shared', 'APPLE_TEAM_ID',
  '--upload', 'APPSTORE_KEY_ID', 'APPSTORE_ISSUER_ID', 'APPSTORE_PRIVATE_KEY',
];
const NAMES = IOS.slice(1).filter((name) => !name.startsWith('--'));

/** Runs the signing gate with the listed secrets set and the rest missing. */
function gate(mode, set) {
  const env = { MODE: mode };
  for (const name of NAMES) env[`HAS_${name}`] = String(set.includes(name));
  return run(bash, [path.join(here, 'signing-gate.sh'), ...IOS], env);
}

const SIGNING = ['IOS_DIST_CERT_P12_BASE64', 'IOS_DIST_CERT_PASSWORD', 'IOS_PROVISIONING_PROFILE_BASE64', 'APPLE_TEAM_ID'];
const UPLOAD = ['APPSTORE_KEY_ID', 'APPSTORE_ISSUER_ID', 'APPSTORE_PRIVATE_KEY'];

test('a dry run signs nothing, even with every secret set', () => {
  const result = gate('dry-run', [...SIGNING, ...UPLOAD]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^ready=false\nupload=false$/m);
});

test('signing needs the whole signing set; upload mode also needs the upload set', () => {
  assert.match(gate('sign', SIGNING).stdout, /^ready=true\nupload=false$/m);
  // The upload secrets are not looked at outside upload mode.
  assert.match(gate('sign', [...SIGNING, ...UPLOAD]).stdout, /^ready=true\nupload=false$/m);
  assert.match(gate('upload', [...SIGNING, ...UPLOAD]).stdout, /^ready=true\nupload=true$/m);
  const noUpload = gate('upload', SIGNING);
  assert.match(noUpload.stdout, /Not uploading, because none of these secrets is set: APPSTORE_KEY_ID/);
  assert.match(noUpload.stdout, /^ready=true\nupload=false$/m);
});

test('a platform with none of its own secrets builds unsigned and says so', () => {
  // APPLE_TEAM_ID is shared with the macOS build, so on its own it does not configure iOS.
  for (const set of [[], ['APPLE_TEAM_ID']]) {
    const result = gate('sign', set);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /iOS: not signed or uploaded, because none of these secrets is set/);
    assert.match(result.stdout, /^ready=false\nupload=false$/m);
  }
});

test('a partly configured platform fails and names what is missing', () => {
  const partSigning = gate('sign', ['IOS_DIST_CERT_P12_BASE64']);
  assert.equal(partSigning.status, 1);
  assert.match(partSigning.stdout, /signing is only partly configured. Missing secrets: IOS_DIST_CERT_PASSWORD/);
  const uploadOnly = gate('upload', UPLOAD);
  assert.equal(uploadOnly.status, 1);
  assert.match(uploadOnly.stdout, /Missing secrets: IOS_DIST_CERT_P12_BASE64/);
  const partUpload = gate('upload', [...SIGNING, 'APPSTORE_KEY_ID']);
  assert.equal(partUpload.status, 1);
  assert.match(partUpload.stdout, /upload is only partly configured. Missing secrets: APPSTORE_ISSUER_ID APPSTORE_PRIVATE_KEY/);
});

test('the signing gate takes only true or false, and never prints what it was given instead', () => {
  const env = { MODE: 'sign', HAS_KEY: 'not-a-flag-value' };
  const result = run(bash, [path.join(here, 'signing-gate.sh'), 'Android', 'KEY'], env);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /HAS_KEY must be true or false/);
  assert.doesNotMatch(result.stdout + result.stderr, /not-a-flag-value/);
  assert.notEqual(run(bash, [path.join(here, 'signing-gate.sh'), 'Android', 'KEY'], { MODE: 'sign' }).status, 0);
  assert.notEqual(run(bash, [path.join(here, 'signing-gate.sh'), 'Android'], { MODE: 'production' }).status, 0);
});

const xcconfig = path.join(here, '../../viewer-react/mobile/ios/version.xcconfig');

function version(env, config = xcconfig) {
  return run(bash, [path.join(here, 'mobile-version.sh'), config], env);
}

test('a mobile release takes the version and build number of version.xcconfig', () => {
  const text = readFileSync(xcconfig, 'utf8');
  const name = /^MARKETING_VERSION\s*=\s*(\S+)/m.exec(text)[1];
  const build = /^CURRENT_PROJECT_VERSION\s*=\s*(\d+)/m.exec(text)[1];
  const result = version({});
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, `version=${name}\nbuild=${build}\nxcode=27.2\nrunner=xcode-27\n`);
});

test('a mobile release can set its own version, build number and Xcode', () => {
  const result = version({ VERSION_NAME: '1.0', BUILD_NUMBER: '3', XCODE_VERSION: '26.6' });
  assert.equal(result.stdout, 'version=1.0\nbuild=3\nxcode=26.6\nrunner=macos-26\n');
});

test('a mobile release refuses versions the stores cannot take', () => {
  for (const env of [
    { VERSION_NAME: '1.0.0.1' },
    { VERSION_NAME: 'v1.0' },
    { VERSION_NAME: '1.0; true' },
    { VERSION_NAME: '1.0-rc.1' },
    { BUILD_NUMBER: '0' },
    { BUILD_NUMBER: '2100000001' },
    { BUILD_NUMBER: '4b' },
    { XCODE_VERSION: '16.4' },
    { XCODE_VERSION: '27.0/../..' },
  ]) {
    const result = version(env);
    assert.equal(result.status, 1, JSON.stringify(env));
    assert.match(result.stdout, /^::error::/m, JSON.stringify(env));
  }
});

/** A provisioning profile as `security cms -D` writes it, with one signing certificate. */
function profile(overrides = {}) {
  const certificate = randomBytes(64);
  const values = {
    appId: 'ABCDE12345.com.companionintelligence.atlas',
    team: 'ABCDE12345',
    expires: '2099-01-01T00:00:00Z',
    extra: '',
    ...overrides,
  };
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Name</key><string>Sample profile name</string>
<key>TeamName</key><string>Sample team name</string>
<key>UUID</key><string>00000000-1111-2222-3333-444444444444</string>
<key>TeamIdentifier</key><array><string>${values.team}</string></array>
<key>Entitlements</key><dict><key>application-identifier</key><string>${values.appId}</string></dict>
<key>ExpirationDate</key><date>${values.expires}</date>
<key>DeveloperCertificates</key><array><data>${certificate.toString('base64')}</data></array>
${values.extra}
</dict></plist>
`;
  return { xml, identity: createHash('sha1').update(certificate).digest('hex') };
}

function checkProfile({ xml, identity }, { team = 'ABCDE12345', signer = identity } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'ios-profile-'));
  try {
    const file = path.join(dir, 'profile.plist');
    writeFileSync(file, xml);
    return run('python3', ['-I', path.join(here, 'ios-profile.py'), file, signer, 'com.companionintelligence.atlas'], {
      APPLE_TEAM_ID: team,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// The helper runs on the macOS runner. Windows has no python3 of its own.
const profiles = { skip: process.platform === 'win32' && 'needs python3' };

test('an App Store profile for the app, team and certificate is accepted', profiles, () => {
  const result = checkProfile(profile());
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '00000000-1111-2222-3333-444444444444\n');
});

test('a profile that cannot sign the store build is refused without naming it', profiles, () => {
  const cases = [
    [profile({ appId: 'ABCDE12345.com.example.other' }), {}, /another app ID/],
    [profile({ team: 'ZZZZZ99999' }), {}, /a team other than APPLE_TEAM_ID/],
    [profile({ extra: '<key>ProvisionedDevices</key><array/>' }), {}, /not an App Store profile/],
    [profile({ expires: '2020-01-01T00:00:00Z' }), {}, /expired/],
    [profile(), { signer: '0'.repeat(40) }, /does not include the certificate/],
  ];
  for (const [input, options, reason] of cases) {
    const result = checkProfile(input, options);
    assert.equal(result.status, 1);
    assert.match(result.stderr, reason);
    assert.doesNotMatch(result.stdout + result.stderr, /Sample (profile|team) name/);
  }
});
