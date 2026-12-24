import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const script = path.join(import.meta.dirname, '../scripts/after-copy.mjs');
const COPIES = { ios: 'ios/App/App/public', android: 'android/app/src/main/assets/public' };
const FILES = ['headset/index.html', 'offline/index.html', 'screenshots/wide-globe.webp', 'xr/profiles/profilesList.json', 'xr/earth.jpg', 'index.html'];

/** Runs the hook the way the Capacitor CLI does, on two small copies, and says what is left. */
function run(platform) {
  const app = mkdtempSync(path.join(tmpdir(), 'atlas-copy-'));
  try {
    cpSync(script, path.join(app, 'scripts/after-copy.mjs'));
    for (const file of Object.values(COPIES).flatMap((copy) => FILES.map((name) => path.join(app, copy, name)))) {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, 'x');
    }
    const { CAPACITOR_PLATFORM_NAME: _, ...env } = process.env;
    const { status, stderr } = spawnSync(process.execPath, [path.join(app, 'scripts/after-copy.mjs')],
      { env: platform ? { ...env, CAPACITOR_PLATFORM_NAME: platform } : env, encoding: 'utf8' });
    const left = Object.fromEntries(Object.entries(COPIES)
      .map(([name, copy]) => [name, FILES.filter((file) => existsSync(path.join(app, copy, file)))]));
    return { status, stderr, left };
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}

const APP_FILES = ['xr/earth.jpg', 'index.html'];

test('An app copy loses what only browsers use, and the other app keeps its own', () => {
  assert.deepEqual(run('ios'), { status: 0, stderr: '', left: { ios: APP_FILES, android: FILES } });
  assert.deepEqual(run('android'), { status: 0, stderr: '', left: { ios: FILES, android: APP_FILES } });
});

test('A plain cap sync also runs the hook for the web, which has no copy', () => {
  assert.deepEqual(run('web'), { status: 0, stderr: '', left: { ios: FILES, android: FILES } });
});

test('The hook says so when nothing tells it which app was copied', () => {
  const { status, stderr } = run();
  assert.equal(status, 1);
  assert.match(stderr, /Run this through the Capacitor CLI/);
});
