// The Android release helpers: the 16 KB page size check, the permission list and the Google Play
// upload.
// Run with `npm run test:ci`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

import { bundleConfigProblem, checkPackage } from './check-android-16kb.mjs';
import { ALLOWED, permissionsIn, problems as permissionProblems } from './check-android-permissions.mjs';
import { PACKAGE, jwtAssertion, parseServiceAccount, uploadToInternalTrack } from './upload-play-internal.mjs';

/** A 64-bit little-endian ELF file with one LOAD segment per alignment. */
function elf(...alignments) {
  const out = Buffer.alloc(64 + 56 * alignments.length);
  out.writeUInt32BE(0x7f454c46, 0);
  out[4] = 2;
  out[5] = 1;
  out.writeBigUInt64LE(64n, 32);
  out.writeUInt16LE(56, 54);
  out.writeUInt16LE(alignments.length, 56);
  alignments.forEach((alignment, index) => {
    const at = 64 + 56 * index;
    out.writeUInt32LE(1, at);
    out.writeBigUInt64LE(BigInt(alignment), at + 48);
  });
  return out;
}

/** A zip file. `aligned` pads a stored entry's local header so its data starts on 16 KiB. */
function zip(files) {
  const locals = [];
  const directory = [];
  let offset = 0;
  for (const { name, data = Buffer.alloc(0), deflate = false, aligned = false } of files) {
    const body = deflate ? deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name);
    const pad = aligned ? (0x4000 - ((offset + 30 + nameBytes.length) % 0x4000)) % 0x4000 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    local.writeUInt16LE(pad, 28);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(deflate ? 8 : 0, 10);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, Buffer.alloc(pad), body);
    directory.push(entry, nameBytes);
    offset += 30 + nameBytes.length + pad + body.length;
  }
  const central = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, central, end]);
}

const APK = { name: 'AndroidManifest.xml', data: Buffer.from('manifest') };

test('an APK without native code needs nothing more', () => {
  const { bundle, libraries, problems } = checkPackage(zip([APK, { name: 'classes.dex', data: Buffer.from('dex') }]));
  assert.equal(bundle, false);
  assert.deepEqual([libraries, problems], [[], []]);
});

test('an APK library must be 16 KB aligned inside and, when stored, in the zip', () => {
  const good = { name: 'lib/arm64-v8a/libgood.so', data: elf(0x4000, 0x4000), aligned: true };
  const packed = { name: 'lib/x86_64/libpacked.so', data: elf(0x10000), deflate: true };
  // 32-bit code runs on 4 KB pages only, so it is not checked.
  const old = { name: 'lib/armeabi-v7a/libold.so', data: elf(0x1000) };
  assert.deepEqual(checkPackage(zip([APK, good, packed, old])).problems, []);

  const small = { name: 'lib/arm64-v8a/libsmall.so', data: elf(0x4000, 0x1000), aligned: true };
  const shifted = { name: 'lib/x86_64/libshifted.so', data: elf(0x4000) };
  const broken = { name: 'lib/arm64-v8a/libbroken.so', data: Buffer.from('not an ELF file'), deflate: true };
  const { problems } = checkPackage(zip([APK, small, shifted, broken]));
  assert.equal(problems.length, 3, problems.join('\n'));
  assert.match(problems[0], /libsmall\.so: ELF LOAD alignment 0x4000, 0x1000/);
  assert.match(problems[1], /libshifted\.so: stored uncompressed but not on a 16 KiB boundary/);
  assert.match(problems[2], /libbroken\.so: not a 64-bit little-endian ELF file/);
});

test('an app bundle is read module by module, and its config must ask for 16 KB pages', () => {
  const aab = zip([
    { name: 'BundleConfig.pb' },
    { name: 'base/manifest/AndroidManifest.xml' },
    { name: 'base/lib/arm64-v8a/libgood.so', data: elf(0x4000) },
    { name: 'feature/lib/x86_64/libsmall.so', data: elf(0x1000), deflate: true },
  ]);
  const { bundle, libraries, problems } = checkPackage(aab);
  assert.equal(bundle, true);
  assert.equal(libraries.length, 2);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /feature\/lib\/x86_64\/libsmall\.so/);

  assert.match(bundleConfigProblem('app.aab', undefined), /BUNDLETOOL_JAR/);
  const answers = (stdout, status = 0) => () => ({ status, stdout, stderr: 'boom' });
  assert.equal(bundleConfigProblem('app.aab', 'tool.jar', answers('"alignment": "PAGE_ALIGNMENT_16K"')), null);
  assert.match(bundleConfigProblem('app.aab', 'tool.jar', answers('{}')), /does not ask for PAGE_ALIGNMENT_16K/);
  assert.match(bundleConfigProblem('app.aab', 'tool.jar', answers('', 1)), /dump config failed: boom/);
  assert.throws(() => checkPackage(zip([{ name: 'readme.txt' }])), /not an APK or app bundle/);
});

test('a build may ask only for the permissions on the list, whichever tool printed them', () => {
  const aapt2 = [
    'package: com.companionintelligence.atlas',
    "uses-permission: name='android.permission.INTERNET'",
    "uses-permission: name='android.permission.WRITE_EXTERNAL_STORAGE' maxSdkVersion='28'",
    "uses-permission-sdk-23: name='android.permission.CAMERA'",
    'permission: com.companionintelligence.atlas.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION',
    "uses-permission: name='com.companionintelligence.atlas.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'",
  ].join('\n');
  const added = ['android.permission.CAMERA', 'android.permission.WRITE_EXTERNAL_STORAGE'];
  const rest = ['android.permission.INTERNET', 'com.companionintelligence.atlas.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'];
  assert.deepEqual(permissionsIn(aapt2), [...added, ...rest].sort());
  const found = permissionProblems(aapt2);
  assert.equal(found.length, 2, found.join('\n'));
  added.forEach((name, index) => assert.ok(found[index].includes(name), found[index]));

  assert.deepEqual(permissionProblems(`${ALLOWED.join('\n')}\n`), []);
  assert.equal(permissionProblems('').length, 1, 'a tool that printed nothing does not pass');
});

test("the permission list agrees with the app's manifest", () => {
  const manifest = readFileSync(new URL('../../viewer-react/mobile/android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8');
  const entries = manifest.replace(/<!--[\s\S]*?-->/g, '').match(/<uses-permission[^>]*>/g);
  assert.ok(entries?.length > 0);
  for (const entry of entries) {
    const name = /android:name="([^"]+)"/.exec(entry)[1];
    const removed = entry.includes('tools:node="remove"');
    assert.equal(ALLOWED.includes(name), !removed, `${name} is ${removed ? 'removed from' : 'requested in'} the manifest`);
  }
});

test('a helper started through a link still does its work, so nothing passes unchecked', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'atlas-ci-link-'));
  try {
    // A junction is the link to a folder that Windows lets everybody make. Elsewhere the word means nothing.
    symlinkSync(path.dirname(fileURLToPath(import.meta.url)), path.join(dir, 'ci'), 'junction');
    for (const name of ['check-android-16kb.mjs', 'check-android-permissions.mjs', 'upload-play-internal.mjs']) {
      const { status } = spawnSync(process.execPath, [path.join(dir, 'ci', name)], { input: '', env: { PATH: process.env.PATH } });
      assert.ok(status > 0, `${name} got nothing to work on and answered ${status}`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const ACCOUNT = { client_email: 'uploader@project.example.com', private_key: privateKey };

/** A fake Play API that records the calls and answers each with a status and a body. */
function play(overrides = {}) {
  const calls = [];
  const answers = {
    'POST https://oauth2.googleapis.com/token': { access_token: 'token-1' },
    'POST /edits': { id: 'edit-1' },
    'POST /bundles': { versionCode: 4 },
    ...overrides,
  };
  const fetch = async (url, init) => {
    calls.push({ url, ...init });
    const key = url.includes('oauth2') ? `${init.method} ${url}`
      : url.includes('/bundles') ? 'POST /bundles'
        : url.endsWith('/edits') ? 'POST /edits'
          : url.includes('/tracks/') ? 'PUT /tracks'
            : url.includes(':commit') ? 'POST :commit' : 'DELETE /edit';
    const answer = answers[key] ?? {};
    const status = answer.status ?? 200;
    return { ok: status < 300, status, text: async () => JSON.stringify(answer) };
  };
  return { calls, fetch };
}

test('the upload goes to internal testing only, and leaves a release in review alone', async () => {
  const { calls, fetch } = play();
  const code = await uploadToInternalTrack({ account: ACCOUNT, bundle: Buffer.from('aab'), fetch, log: () => {} });
  assert.equal(code, 4);
  const api = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
  assert.equal(PACKAGE, 'com.companionintelligence.atlas');
  assert.deepEqual(calls.map((call) => `${call.method} ${call.url}`), [
    'POST https://oauth2.googleapis.com/token',
    `POST ${api}/edits`,
    `POST https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}/edits/edit-1/bundles?uploadType=media`,
    `PUT ${api}/edits/edit-1/tracks/internal`,
    `POST ${api}/edits/edit-1:commit?changesInReviewBehavior=ERROR_IF_IN_REVIEW`,
  ]);
  assert.deepEqual(JSON.parse(calls[3].body), { track: 'internal', releases: [{ status: 'draft', versionCodes: ['4'] }] });
});

test('a failed step deletes the edit and reports the failure', async () => {
  const { calls, fetch } = play({ 'PUT /tracks': { status: 403, error: 'denied' } });
  await assert.rejects(
    uploadToInternalTrack({ account: ACCOUNT, bundle: Buffer.from('aab'), status: 'completed', fetch, log: () => {} }),
    /Assigning version code 4 to internal testing failed with HTTP 403/,
  );
  assert.equal(calls.at(-1).method, 'DELETE');
  await assert.rejects(uploadToInternalTrack({ account: ACCOUNT, bundle: Buffer.from('aab'), status: 'production', fetch }), /draft or completed/);
});

test('the service account signs its own request, and a bad key is not echoed', () => {
  const [header, claims, signature] = jwtAssertion(ACCOUNT, 1_000).split('.');
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {
    iss: ACCOUNT.client_email,
    scope: 'https://www.googleapis.com/auth/androidpublisher',
    aud: 'https://oauth2.googleapis.com/token',
    iat: 1_000,
    exp: 4_600,
  });
  assert.ok(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url'));
  assert.throws(() => parseServiceAccount('{"private_key": "abc'), (error) => !error.message.includes('abc'));
  assert.throws(() => parseServiceAccount(undefined), /missing or is not valid JSON/);
  assert.throws(() => parseServiceAccount('{}'), /needs client_email and private_key/);
});
