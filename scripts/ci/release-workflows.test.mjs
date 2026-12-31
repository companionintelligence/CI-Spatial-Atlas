// What the release workflows do with key material, which branch, tag and commit they publish from,
// which names they give the images, what a deploy checks on the live site, and what their gated
// triggers carry, checked by running the workflows' own step text with the platform tools stubbed.
// Nothing is signed, uploaded or fetched. Run by `npm run test:ci`. TEST_BASH=/bin/bash runs the
// steps under that shell.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
const bash = process.env.TEST_BASH || 'bash';
const workflow = (name) => readFileSync(path.join(ROOT, '.github/workflows', name), 'utf8');
// Windows cannot start the stand-in tools below, which are shell scripts, and has no jq.
const unix = { skip: process.platform === 'win32' && 'needs /bin/sh and jq' };

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));
function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), 'release-workflow-'));
  made.push(dir);
  return dir;
}

/** The step called `name`: its text, from its `- name:` line to the next step. */
function step(text, name) {
  const lines = text.split('\n');
  const found = lines.flatMap((line, index) => (line === `      - name: ${name}` ? [index] : []));
  assert.equal(found.length, 1, `expected one step called "${name}", found ${found.length}`);
  const body = [];
  for (let at = found[0]; at < lines.length; at += 1) {
    if (at > found[0] && lines[at] !== '' && !lines[at].startsWith('        ')) break;
    body.push(lines[at]);
  }
  return body.join('\n');
}

/** The shell script of a step's `run: |` block. */
function script(stepText) {
  const lines = stepText.split('\n');
  const at = lines.indexOf('        run: |');
  assert.notEqual(at, -1, 'the step has a `run: |` block');
  const out = [];
  for (const line of lines.slice(at + 1)) {
    if (line !== '' && !line.startsWith('          ')) break;
    out.push(line.slice(10));
  }
  return out.join('\n');
}

/** The variable names in the step's `env:` block, in order. */
function envNames(stepText) {
  const lines = stepText.split('\n');
  const at = lines.indexOf('        env:');
  const names = [];
  if (at === -1) return names;
  for (const line of lines.slice(at + 1)) {
    const match = /^ {10}([A-Z][A-Z0-9_]*):/.exec(line);
    if (match) names.push(match[1]);
    else if (!line.startsWith('          ')) break;
  }
  return names;
}

/**
 * A folder of stand-in tools, to put first on the PATH. Each one notes the environment and the
 * arguments it was started with. `wrap` names real tools to run after noting; `fake` gives the
 * body of a tool that is not run for real (a string, or a function of the log folder).
 */
function tools(dir, { wrap = [], fake = {} }) {
  const bin = path.join(dir, 'bin');
  const log = path.join(dir, 'log');
  mkdirSync(bin);
  mkdirSync(log);
  const install = (name, body) => {
    const file = path.join(bin, name);
    writeFileSync(file, `#!/bin/bash\nenv >>"${log}/${name}.env"\necho "$*" >>"${log}/${name}.args"\n${body}\n`);
    chmodSync(file, 0o755);
  };
  for (const name of wrap) {
    const real = spawnSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim();
    assert.ok(real, `${name} is installed`);
    install(name, `exec "${real}" "$@"`);
  }
  for (const [name, body] of Object.entries(fake)) install(name, typeof body === 'function' ? body(log) : body);
  const read = (name, kind) => readFileSync(path.join(log, `${name}.${kind}`), 'utf8');
  return {
    bin,
    log,
    // These throw when the tool never ran, so a check of its environment cannot pass on nothing.
    seen: (name) => read(name, 'env'),
    args: (name) => read(name, 'args'),
    file: (name) => readFileSync(path.join(log, name), 'utf8'),
  };
}

function stepEnv(dir, stub) {
  const temp = path.join(dir, 'runner-temp');
  mkdirSync(temp, { recursive: true });
  return {
    PATH: `${stub.bin}:${process.env.PATH}`,
    HOME: path.join(dir, 'home'),
    RUNNER_TEMP: temp,
    GITHUB_ENV: path.join(dir, 'github-env'),
    GITHUB_STEP_SUMMARY: path.join(dir, 'summary'),
  };
}

function run(scriptText, dir, env) {
  return spawnSync(bash, ['-c', scriptText], { cwd: dir, env, encoding: 'utf8' });
}

function assertNoSecrets(stub, tool, secrets) {
  const seen = stub.seen(tool);
  for (const [name, value] of Object.entries(secrets)) {
    assert.ok(!new RegExp(`^${name}=`, 'm').test(seen), `${tool} was started with ${name} in its environment`);
    assert.ok(!seen.includes(value), `${tool} was started with the value of ${name} in its environment`);
  }
}

// --- the debug key ------------------------------------------------------------------------------

test('the APK check refuses the Android debug key whichever way round its name is written', () => {
  const check = step(workflow('native-release.yml'), 'Check the APK');
  const found = check.match(/^ *if (grep -[A-Za-z]+ '[^'\n]*certificate DN[^'\n]*' "\$RUNNER_TEMP\/apksigner\.txt"); then$/gm);
  assert.equal(found?.length, 1, 'one line of the step looks for the debug key by its certificate name');
  const command = found[0].trim().slice('if '.length, -'; then'.length);

  const flagged = (dn) => {
    const dir = scratch();
    writeFileSync(
      path.join(dir, 'apksigner.txt'),
      `Verifies\nVerified using v2 scheme (APK Signature Scheme v2): true\nNumber of signers: 1\nSigner #1 certificate DN: ${dn}\nSigner #1 certificate SHA-256 digest: 00ff\n`,
    );
    return spawnSync(bash, ['-c', command], { env: { PATH: process.env.PATH, RUNNER_TEMP: dir } }).status === 0;
  };

  // The Android build tools write the debug certificate's name starting with the country.
  for (const dn of ['C=US, O=Android, CN=Android Debug', 'CN=Android Debug, O=Android, C=US', 'O=Android, CN=Android Debug, C=US', 'CN=Android Debug']) {
    assert.equal(flagged(dn), true, `${dn} is the debug key`);
  }
  for (const dn of [
    'CN=Companion Atlas upload key, O=Companion Intelligence, C=US',
    'CN=Companion Atlas throwaway build key',
    'C=US, O=Android Debug Inc., CN=Release',
    'CN=Android Debugging Bridge, C=US',
  ]) {
    assert.equal(flagged(dn), false, `${dn} is not the debug key`);
  }
});

// --- key material stays out of the tools that do not need it ------------------------------------

const KEYCHAIN = {
  APPLE_CERTIFICATE: 'secret-p12-base64',
  APPLE_CERTIFICATE_PASSWORD: 'secret-p12-password',
  APPLE_ID: 'secret-apple-id@example.invalid',
  APPLE_PASSWORD: 'secret-app-specific-password',
  APPLE_TEAM_ID: 'ABCDE12345',
};

const identity = (kind) => `printf '%s\\n' '  1) 0123456789ABCDEF0123456789ABCDEF01234567 "${kind}: Example Holder (ABCDE12345)"' '     1 valid identities found'`;

test('the macOS keychain step starts no tool with an Apple secret in its environment', unix, () => {
  const stepText = step(workflow('native-release.yml'), 'Set up the signing keychain');
  assert.deepEqual(envNames(stepText), Object.keys(KEYCHAIN), 'the step has the secrets this test covers');
  const dir = scratch();
  const stub = tools(dir, {
    wrap: ['awk', 'grep', 'rm'],
    fake: {
      uuidgen: 'echo 00000000-0000-0000-0000-000000000000',
      base64: 'cat',
      security: (log) => `case "$1" in
  import) cat "$2" >"${log}/p12-content" ;;
  find-identity) ${identity('Developer ID Application')} ;;
  find-certificate) echo '-----BEGIN CERTIFICATE-----' ;;
esac`,
      openssl: 'cat >/dev/null; echo "issuer=C = US, O = Apple Inc., OU = G2, CN = Developer ID Certification Authority"',
      xcrun: ':',
    },
  });
  const env = { ...stepEnv(dir, stub), ...KEYCHAIN };
  const result = run(script(stepText), dir, env);
  assert.equal(result.status, 0, result.stderr);

  for (const tool of ['uuidgen', 'base64', 'security', 'awk', 'grep', 'rm', 'openssl', 'xcrun']) assertNoSecrets(stub, tool, KEYCHAIN);

  // The values still reach the commands that need them.
  assert.equal(stub.file('p12-content'), KEYCHAIN.APPLE_CERTIFICATE);
  assert.match(stub.args('security'), /^import \S+ -k \S+ -P secret-p12-password -T /m);
  assert.match(
    stub.args('xcrun'),
    /^notarytool store-credentials atlas-notary --apple-id secret-apple-id@example\.invalid --team-id ABCDE12345 --password secret-app-specific-password --keychain /m,
  );
  assert.match(readFileSync(env.GITHUB_ENV, 'utf8'), /^SIGNING_IDENTITY=0123456789ABCDEF0123456789ABCDEF01234567$/m);
});

test('the macOS keychain step still refuses a certificate from another team', unix, () => {
  const stepText = step(workflow('native-release.yml'), 'Set up the signing keychain');
  const dir = scratch();
  const stub = tools(dir, {
    wrap: ['awk', 'grep', 'rm'],
    fake: {
      uuidgen: 'echo 00000000-0000-0000-0000-000000000000',
      base64: 'cat',
      security: `case "$1" in
  find-identity) printf '%s\\n' '  1) 0123456789ABCDEF0123456789ABCDEF01234567 "Developer ID Application: Example Holder (ZZZZZ99999)"' ;;
esac`,
      openssl: 'cat >/dev/null',
      xcrun: ':',
    },
  });
  const result = run(script(stepText), dir, { ...stepEnv(dir, stub), ...KEYCHAIN });
  assert.equal(result.status, 1);
  assert.match(result.stdout, /::error::The certificate does not belong to the team in APPLE_TEAM_ID\./);
});

const IOS = {
  APPLE_TEAM_ID: 'ABCDE12345',
  CERT_BASE64: 'secret-ios-p12-base64',
  CERT_PASSWORD: 'secret-ios-p12-password',
  PROFILE_BASE64: 'secret-profile-base64',
};

test('the iOS import step gives the team ID to the profile check alone and no secret to any other tool', unix, () => {
  const stepText = step(workflow('mobile-release.yml'), 'Import the distribution certificate and profile');
  assert.deepEqual(envNames(stepText), Object.keys(IOS), 'the step has the secrets this test covers');
  const dir = scratch();
  const stub = tools(dir, {
    wrap: ['awk', 'rm', 'mkdir', 'cp'],
    fake: {
      uuidgen: 'echo 00000000-0000-0000-0000-000000000000',
      base64: 'cat',
      security: (log) => `case "$1" in
  import) cat "$2" >"${log}/p12-content" ;;
  find-identity) ${identity('Apple Distribution')} ;;
  cms) cat "$4" >"${log}/profile-content"; echo '<plist/>' ;;
esac`,
      plutil: 'echo Example',
      python3: 'echo 11111111-2222-3333-4444-555555555555',
    },
  });
  const env = { ...stepEnv(dir, stub), ...IOS };
  const result = run(script(stepText), dir, env);
  assert.equal(result.status, 0, result.stderr);

  for (const tool of ['uuidgen', 'base64', 'security', 'awk', 'rm', 'plutil', 'mkdir', 'cp']) assertNoSecrets(stub, tool, IOS);

  // ios-profile.py reads APPLE_TEAM_ID from its environment; it gets that and nothing else.
  assert.match(stub.seen('python3'), /^APPLE_TEAM_ID=ABCDE12345$/m);
  assertNoSecrets(stub, 'python3', { CERT_BASE64: IOS.CERT_BASE64, CERT_PASSWORD: IOS.CERT_PASSWORD, PROFILE_BASE64: IOS.PROFILE_BASE64 });
  assert.match(stub.args('python3'), /^-I scripts\/ci\/ios-profile\.py \S+ 0123456789ABCDEF0123456789ABCDEF01234567 com\.companionintelligence\.atlas$/m);

  // The values still reach the commands that need them.
  assert.equal(stub.file('p12-content'), IOS.CERT_BASE64);
  assert.equal(stub.file('profile-content'), IOS.PROFILE_BASE64);
  assert.match(stub.args('security'), /^import \S+ -k \S+ -P secret-ios-p12-password -T /m);
  assert.match(readFileSync(env.GITHUB_ENV, 'utf8'), /^PROFILE_UUID=11111111-2222-3333-4444-555555555555$/m);
});

const ANDROID = {
  KEYSTORE_BASE64: 'secret-keystore-base64',
  STORE_PASSWORD: 'secret-store-password',
  KEY_ALIAS: 'secret-key-alias',
  KEY_PASSWORD: 'secret-key-password',
};

test('the bundle-signing step gives the key passwords to jarsigner alone', unix, () => {
  const stepText = step(workflow('mobile-release.yml'), 'Sign the app bundle with the upload key');
  assert.deepEqual(envNames(stepText), Object.keys(ANDROID), 'the step has the secrets this test covers');
  const dir = scratch();
  const stub = tools(dir, {
    wrap: ['tr', 'rm', 'mkdir'],
    fake: {
      base64: 'cat',
      jarsigner: (log) => `cat "$2" >"${log}/keystore-content"`,
    },
  });
  const result = run(script(stepText), dir, { ...stepEnv(dir, stub), ...ANDROID });
  assert.equal(result.status, 0, result.stderr);

  for (const tool of ['tr', 'base64', 'rm', 'mkdir']) assertNoSecrets(stub, tool, ANDROID);

  const seen = stub.seen('jarsigner');
  assert.match(seen, /^STORE_PASSWORD=secret-store-password$/m);
  assert.match(seen, /^KEY_PASSWORD=secret-key-password$/m);
  assertNoSecrets(stub, 'jarsigner', { KEYSTORE_BASE64: ANDROID.KEYSTORE_BASE64, KEY_ALIAS: ANDROID.KEY_ALIAS });
  assert.match(stub.args('jarsigner'), / -storepass:env STORE_PASSWORD -keypass:env KEY_PASSWORD .*app-release\.aab secret-key-alias$/m);
  assert.equal(stub.file('keystore-content'), ANDROID.KEYSTORE_BASE64);
});

// --- which branch and tag may publish -----------------------------------------------------------

test('signing, uploading, publishing and deploying run only from main; a dry run goes from any branch', () => {
  const guards = [
    [step(workflow('mobile-release.yml'), 'Sign and upload only from main'), 'MODE', ['sign', 'upload'], 'dry-run'],
    [step(workflow('deploy-cloudflare.yml'), 'Deploy only from main'), 'DEPLOY', ['true'], 'false'],
    [step(workflow('publish-image.yml'), 'Publish only from main'), 'PUBLISH', ['true'], 'false'],
  ];
  const dir = scratch();
  const status = (guard, name, value, ref) => run(script(guard), dir, { PATH: process.env.PATH, [name]: value, GITHUB_REF: ref }).status;
  for (const [guard, name, real, dry] of guards) {
    assert.deepEqual(envNames(guard), [name]);
    for (const value of real) {
      assert.equal(status(guard, name, value, 'refs/heads/main'), 0, `${value} from main`);
      for (const ref of ['refs/heads/feat/main', 'refs/heads/main-2', 'refs/tags/main', 'refs/tags/v1.0.0']) {
        assert.equal(status(guard, name, value, ref), 1, `${value} from ${ref}`);
      }
    }
    assert.equal(status(guard, name, dry, 'refs/heads/feat/x'), 0, 'a dry run from a branch');
  }

  // The guard is the first step, so nothing is checked out, built or read before it.
  for (const [name, first] of [['mobile-release.yml', 'Sign and upload only from main'], ['deploy-cloudflare.yml', 'Deploy only from main'], ['publish-image.yml', 'Publish only from main']]) {
    const steps = workflow(name).split('\n').filter((line) => /^ {6}- /.test(line));
    assert.equal(steps[0], `      - name: ${first}`);
  }
});

test('publishing an image waits for the branch and the tag, and moves :latest only for the newest release', () => {
  const dir = scratch();
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
  const git = (...args) => assert.equal(spawnSync('git', args, { cwd: dir, env }).status, 0, `git ${args.join(' ')}`);
  git('init', '-q');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-q', '--allow-empty', '-m', 'one');
  for (const tag of ['v0.9.0', 'v0.10.0', 'v0.10.1-rc.1', 'v1-preview', 'viewer-1.0.0']) git('tag', tag);

  const jobs = workflow('publish-image.yml').split('\n  publish-api:\n');
  assert.equal(jobs.length, 2, 'one job for each image');
  for (const job of jobs) {
    assert.match(job, /\n {4}needs: preflight\n/);
    const compute = script(step(job, 'Compute tags'));
    const tags = (tag) => {
      const output = path.join(dir, 'output');
      writeFileSync(output, '');
      const result = run(compute, dir, { ...env, IMAGE_NAME: 'registry/image', INPUT_TAG: tag, COMMIT: '', GITHUB_OUTPUT: output });
      assert.equal(result.status, 0, result.stderr);
      return /^tags=(.*)$/m.exec(readFileSync(output, 'utf8'))[1].split(',').slice(1);
    };
    assert.deepEqual(tags('v0.10.0'), ['registry/image:v0.10.0', 'registry/image:latest']);
    assert.deepEqual(tags('v0.9.0'), ['registry/image:v0.9.0'], 'an older release');
    assert.deepEqual(tags('v0.10.1-rc.1'), ['registry/image:v0.10.1-rc.1'], 'a release candidate');
    assert.deepEqual(tags('feat/x'), ['registry/image:feat-x'], 'a branch');
  }
});

test('an image is not published under a release tag that names another version', () => {
  const dir = scratch();
  writeFileSync(path.join(dir, 'package.json'), '{"version":"1.2.3"}');
  const check = script(step(workflow('publish-image.yml'), 'Check the tag against the version'));
  const result = (tag) => run(check, dir, { PATH: process.env.PATH, INPUT_TAG: tag });
  for (const tag of ['v1.2.3', 'v1.2.3-rc.1', 'feat/x', '435a457']) {
    assert.equal(result(tag).status, 0, `${tag}: ${result(tag).stderr}`);
  }
  for (const tag of ['v1.2.4', 'v1.2.30', 'v1.3.0-rc.1']) {
    const { status, stdout } = result(tag);
    assert.equal(status, 1, tag);
    assert.match(stdout, /^::error::.*1\.2\.3/m, tag);
  }
});

test('every action is pinned to a commit, with its version beside it', () => {
  for (const name of readdirSync(path.join(ROOT, '.github/workflows'))) {
    for (const line of workflow(name).split('\n').filter((text) => /^\s*(- )?uses:/.test(text))) {
      assert.match(line, /uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+(\.\d+)*$/, name);
    }
  }
});

// --- the live site ------------------------------------------------------------------------------

test('a deploy looks at the live headset page of its own build, and not of the version before', () => {
  const check = script(step(workflow('deploy-cloudflare.yml'), 'Check the headset page'));
  const page = '<script type="module" src="/assets/headset-NEW1.js"></script>';
  const measured = '<script defer src="https://static.cloudflareinsights.com/beacon.min.js"></script>';
  // Like the live site: only a request that asks for HTML gets the page with a measurement script in it. The
  // version before gives the first `late` answers.
  const result = ({ live = page, before = '<script src="/assets/headset-OLD1.js"></script>', late = 0, manifest = 'application/manifest+json' } = {}) => {
    const dir = scratch();
    mkdirSync(path.join(dir, 'viewer-react/dist/headset'), { recursive: true });
    writeFileSync(path.join(dir, 'viewer-react/dist/headset/index.html'), page);
    const stub = tools(dir, { fake: { sleep: ':', curl: (log) => `asked=$(wc -l <"${log}/curl.args")
case "$*" in
  *'%{content_type}'*/headset/) printf 'text/html; charset=utf-8' ;;
  *'%{content_type}'*/headset/manifest.webmanifest) printf '${manifest}' ;;
  *'%{content_type}'*/.well-known/assetlinks.json) printf application/json ;;
  *'Accept: text/html'*Mozilla/*/headset/) if [ "$asked" -gt ${late} ]; then echo '${live}'; else echo '${before}'; fi ;;
  *) exit 22 ;;
esac` } });
    return run(check, dir, stepEnv(dir, stub));
  };
  for (const right of [{}, { late: 3 }, { late: 3, before: measured }]) {
    const { status, stdout, stderr } = result(right);
    assert.equal(status, 0, JSON.stringify(right) + stdout + stderr);
  }
  for (const [wrong, says] of [
    [{ late: 99 }, /^::error::\/headset\/ .*headset-NEW1\.js/m],
    [{ live: '<title>Companion Atlas</title>' }, /^::error::\/headset\/ .*headset-NEW1\.js/m],
    [{ manifest: 'text/html' }, /^::error::\/headset\/manifest\.webmanifest answers as text\/html/m],
    [{ live: page + measured }, /^::error::.*Web Analytics.*atlas\.ci\.computer/m],
  ]) {
    const { status, stdout } = result(wrong);
    assert.equal(status, 1, JSON.stringify(wrong));
    assert.match(stdout, says);
  }
});

test('a deploy has started the site in a browser before it changes anything', () => {
  const text = workflow('deploy-cloudflare.yml');
  const at = ['Build viewer-react', 'Open the map and the VR page in Chrome', 'Apply D1 migrations', 'Deploy to Cloudflare']
    .map((name) => text.indexOf(`      - name: ${name}\n`));
  assert.ok(at[0] !== -1 && at.every((place, i) => !i || place > at[i - 1]), 'the steps run in that order');
  assert.doesNotMatch(step(text, 'Open the map and the VR page in Chrome'), /\n {8}(if|continue-on-error):/);
});

// --- the phone builds ---------------------------------------------------------------------------

test('the phone builds make their licence notices first, and the web build and the sync carry them', () => {
  const { scripts } = JSON.parse(readFileSync(path.join(ROOT, 'viewer-react/mobile/package.json'), 'utf8'));
  const label = { ios: 'iOS', android: 'Android' };
  const builds = [['mobile-build.yml', 'ios'], ['mobile-build.yml', 'android'], ['mobile-release.yml', 'ios'],
    ['mobile-release.yml', 'android'], ['native-release.yml', 'android']];
  for (const [name, platform] of builds) {
    const where = `${name}, ${platform}`;
    const [top, jobs] = workflow(name).split('\njobs:\n');
    const job = `\n${jobs}`.split(`\n  ${platform}:\n`)[1].split(/\n {2}\S/)[0];
    const at = ['Third-party notices', 'Build web bundle', `Capacitor sync (${label[platform]})`].map((title) => job.indexOf(`      - name: ${title}\n`));
    assert.ok(at[0] !== -1 && at[0] < at[1] && at[1] < at[2], `${where}: the steps run in that order`);

    assert.match(step(job, 'Third-party notices'), new RegExp(`npm run notices:${platform}( |$)`, 'm'), where);
    const folder = /^ {10}ATLAS_NOTICES_DIR: \$\{\{ github\.workspace \}\}\/viewer-react\/mobile\/(\S+)$/m.exec(step(job, 'Build web bundle'))?.[1];
    assert.ok(folder, `${where}: the web build is told where the notices are`);
    assert.ok(scripts[`notices:${platform}`]?.endsWith(` --out ${folder}`), `notices:${platform} writes to ${folder}`);
    assert.match(`${top}\n${job}`, /^ +ATLAS_NOTICES_STRICT: '1'$/m, `${where}: a licence it cannot account for stops it`);
  }
});

test('the release form and the script it runs pick the same Xcode', () => {
  const offered = /\n {6}xcode_version:\n(?: {8}.*\n)*? {8}default: '([^']+)'\n/.exec(workflow('mobile-release.yml'))[1];
  const config = path.join(ROOT, 'viewer-react/mobile/ios/version.xcconfig');
  const result = spawnSync(bash, [path.join(ROOT, 'scripts/ci/mobile-version.sh'), config], { env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.match(result.stdout, new RegExp(`^xcode=${offered.replace('.', '\\.')}$`, 'm'));
});

// --- the iOS archive ----------------------------------------------------------------------------

test('the Swift packages are fetched before the signing key is imported, by a step that holds no secret', () => {
  const text = workflow('mobile-release.yml');
  const at = (name) => text.indexOf(`      - name: ${name}\n`);
  const [sync, resolve, imported, archive] = ['Capacitor sync (iOS)', 'Resolve the Swift packages', 'Import the distribution certificate and profile', 'Archive (Release)'].map(at);
  assert.ok(sync !== -1 && sync < resolve && resolve < imported && imported < archive, 'the steps run in that order');

  const resolveStep = step(text, 'Resolve the Swift packages');
  assert.match(resolveStep, /\n {8}working-directory: viewer-react\/mobile\/ios\/App\n/);
  assert.match(resolveStep, /\n {8}run: xcodebuild -resolvePackageDependencies -project App\.xcodeproj -scheme App\n?$/);
  assert.doesNotMatch(resolveStep, /secrets\.|\n {8}env:/);
  assert.doesNotMatch(resolveStep, /\n {8}if:/, 'it runs on a dry run too, which archives the same packages');
});

// --- the gated triggers -------------------------------------------------------------------------

test('ci-local restore keeps the deploy input: the commented original declares it as the live trigger does', () => {
  const text = workflow('deploy-cloudflare.yml');
  const begin = text.indexOf('# >>> ci-local:gated');
  const end = text.indexOf('# <<< ci-local:gated');
  assert.ok(begin !== -1 && end > begin, 'the workflow carries its original triggers');

  // `ci-local restore` puts the commented lines back as the on: block, uncommented.
  const restored = text
    .slice(text.indexOf('\n', begin) + 1, end)
    .split('\n')
    .filter(Boolean)
    .map((line) => line.replace(/^# ?/, ''));
  const live = text
    .slice(text.indexOf('\non:\n') + 1, text.indexOf('\npermissions:'))
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(restored.slice(0, 3), ['on:', '  push:', '    branches: [main]']);
  assert.ok(restored.includes('    inputs:'), 'the original workflow_dispatch trigger declares inputs');

  const inputs = (lines) => lines.slice(lines.indexOf('    inputs:')).join('\n');
  assert.equal(inputs(restored), inputs(live));
  assert.match(inputs(live), /\n {6}deploy:\n(?:.*\n)* {8}default: false$/);
});

// --- images built before the release tag exists ---------------------------------------------------

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
};

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, ...GIT_ENV } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

/** A stand-in for the GitHub repository (two versions on main, one on a branch) and a clone of it. */
function repository() {
  const dir = scratch();
  const origin = path.join(dir, 'owner/atlas');
  mkdirSync(origin, { recursive: true });
  git(origin, 'init', '-q', '-b', 'main');
  const commit = (version) => {
    writeFileSync(path.join(origin, 'package.json'), JSON.stringify({ version }));
    git(origin, 'add', '.');
    git(origin, 'commit', '-q', '-m', version);
    return git(origin, 'rev-parse', 'HEAD');
  };
  const old = commit('0.3.3');
  const release = commit('0.4.0');
  git(origin, 'checkout', '-q', '-b', 'side');
  writeFileSync(path.join(origin, 'side'), '');
  const side = commit('0.4.0');
  git(origin, 'checkout', '-q', 'main');
  const clone = path.join(dir, 'clone');
  git(dir, 'clone', '-q', origin, clone);
  return { dir, origin, clone, old, release, side };
}

test('an image run given a commit refuses anything that could mislabel the release', unix, () => {
  const check = script(step(workflow('publish-image.yml'), 'Check the commit and the tag'));
  const repo = repository();
  const tryIt = (COMMIT, TAG = 'v0.4.0') => {
    const result = run(check, repo.clone, { PATH: process.env.PATH, ...GIT_ENV, COMMIT, TAG });
    return { ok: result.status === 0, said: result.stdout + result.stderr };
  };

  assert.equal(tryIt(repo.release).ok, true, 'a commit on main, before its tag exists');
  assert.equal(tryIt(repo.release, 'v0.4.0-rc.1').ok, true, 'a release candidate');

  const marker = path.join(repo.dir, 'ran');
  for (const bad of [repo.release.slice(0, 12), repo.release.toUpperCase(), 'main', `${repo.release}\n`, ` ${repo.release}`, `$(touch ${marker})`, `--help; touch ${marker}`]) {
    assert.match(tryIt(bad).said, /must be a full commit id/, JSON.stringify(bad));
  }
  assert.equal(existsSync(marker), false, 'the input is never run as a command');
  for (const bad of ['main', '0.4.0', 'v0.4', 'v0.4.0/x', 'v0.4.0\nlatest']) {
    assert.match(tryIt(repo.release, bad).said, /must be a release tag/, JSON.stringify(bad));
  }
  assert.match(tryIt(repo.side).said, /is not on main/);
  assert.match(tryIt('0'.repeat(40)).said, /is not on main/);
  assert.match(tryIt(repo.old).said, /does not match version 0\.3\.3/);

  git(repo.origin, 'tag', 'v0.4.0', repo.release);
  assert.equal(tryIt(repo.release).ok, true, 'the tag is already on this commit');
  git(repo.origin, 'tag', '-f', 'v0.4.0', repo.old);
  assert.match(tryIt(repo.release).said, /already exists on/);
  // An annotated tag has an id of its own; what counts is the commit it points at.
  git(repo.origin, 'tag', '-f', '-a', '-m', 'x', 'v0.4.0', repo.release);
  assert.equal(tryIt(repo.release).ok, true, 'an annotated tag on this commit');
});

test('images get the version and latest only once the tag is on the commit they were built from', () => {
  const wait = script(step(workflow('publish-image.yml'), 'Wait for the tag'));
  const repo = repository();
  const attempt = (sleep) => {
    const dir = scratch();
    const stub = tools(dir, { fake: { sleep } });
    const result = run(wait, dir, {
      ...stepEnv(dir, stub), ...GIT_ENV, TAG: 'v0.4.0', COMMIT: repo.release,
      GITHUB_SERVER_URL: path.dirname(path.dirname(repo.origin)), GITHUB_REPOSITORY: 'owner/atlas',
    });
    return { ok: result.status === 0, said: result.stdout + result.stderr, stub };
  };

  const never = attempt('exit 0');
  assert.equal(never.ok, false);
  assert.match(never.said, /There is no tag v0\.4\.0 after 30 minutes/);
  assert.equal(never.stub.args('sleep'), '15\n'.repeat(120), 'it waited 30 minutes');

  // The tag appears during the first wait.
  const appears = attempt(`git -C "${repo.origin}" tag v0.4.0 ${repo.release}`);
  assert.equal(appears.ok, true, appears.said);
  assert.equal(appears.stub.args('sleep'), '15\n');

  git(repo.origin, 'tag', '-f', 'v0.4.0', repo.old);
  const elsewhere = attempt('exit 0');
  assert.equal(elsewhere.ok, false);
  assert.match(elsewhere.said, /but these images were built from/);
});

test('a run given a commit pushes only the commit name; an ordinary run pushes the tag too', () => {
  const steps = workflow('publish-image.yml').split(/^      - name: /m).filter((text) => text.startsWith('Compute tags\n'));
  assert.equal(steps.length, 2, 'the viewer and the API each compute their tags');
  const repo = repository();
  git(repo.clone, 'checkout', '-q', repo.release);
  git(repo.clone, 'tag', 'v0.4.0');
  const short = git(repo.clone, 'rev-parse', '--short', 'HEAD');
  for (const text of steps) {
    const tags = (INPUT_TAG, COMMIT) => {
      const output = path.join(scratch(), 'output');
      const result = run(script(text), repo.clone, {
        PATH: process.env.PATH, ...GIT_ENV, IMAGE_NAME: 'reg/img', GITHUB_OUTPUT: output, INPUT_TAG, COMMIT,
      });
      assert.equal(result.status, 0, result.stderr);
      return /^tags=(.*)$/m.exec(readFileSync(output, 'utf8'))[1];
    };
    const sha = `reg/img:sha-${short}`;
    assert.equal(tags('v0.4.0', repo.release), sha);
    assert.equal(tags('v0.4.0', ''), `${sha},reg/img:v0.4.0,reg/img:latest`);
    assert.equal(tags('feat/x', ''), `${sha},reg/img:feat-x`);
  }
});

test('naming the images points both at the digests that were pushed, and stops without one', () => {
  const name = script(step(workflow('publish-image.yml'), 'Add the version and latest'));
  const viewer = `sha256:${'a'.repeat(64)}`;
  const api = `sha256:${'b'.repeat(64)}`;
  const repo = repository();
  for (const [tag, commit] of [['v0.3.3', repo.old], ['v0.4.0', repo.release], ['v0.10.0-rc.1', repo.side]]) git(repo.origin, 'tag', tag, commit);
  const attempt = (API_DIGEST = api) => {
    const dir = scratch();
    const stub = tools(dir, { fake: { docker: '' } });
    const result = run(name, dir, {
      ...stepEnv(dir, stub), ...GIT_ENV, TAG: 'v0.4.0', VIEWER_DIGEST: viewer, API_DIGEST,
      GITHUB_SERVER_URL: path.dirname(path.dirname(repo.origin)), GITHUB_REPOSITORY: 'owner/atlas',
    });
    return { ok: result.status === 0, said: result.stdout + result.stderr, calls: stub.args('docker') };
  };
  const image = (part, digest, names) =>
    `buildx imagetools create ${names.map((n) => `--tag ghcr.io/companionintelligence/companion-atlas-${part}:${n} `).join('')}ghcr.io/companionintelligence/companion-atlas-${part}@${digest}\n`;
  const names = (...expected) => {
    const done = attempt();
    assert.equal(done.ok, true, done.said);
    assert.equal(done.calls, image('viewer', viewer, expected) + image('api', api, expected));
  };
  names('v0.4.0', 'latest');
  assert.equal(attempt('').ok, false);
  git(repo.origin, 'tag', 'v0.10.0', repo.release);
  names('v0.4.0'); // A newer release is there, so :latest stays with it.
});

test('the commit input reaches the image workflow only as an expression, never inside a script', () => {
  const text = workflow('publish-image.yml');
  const uses = text.split('\n').filter((line) => line.includes('inputs.commit'));
  assert.ok(uses.length > 0);
  for (const line of uses) assert.match(line, /^ +(if|ref|COMMIT): /, line);
});
