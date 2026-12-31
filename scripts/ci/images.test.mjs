// What the two images need from this repository: start scripts that their /bin/sh can read.
// Run with `npm run test:ci`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('a clone on Windows has shell scripts with the line endings that a shell can read', () => {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim().split('\n');
  const scripts = git('ls-files', '*.sh', '*/gradlew');
  for (const name of ['server/start.sh', 'viewer-react/offline-maps/start.sh']) assert.ok(scripts.includes(name), name);
  assert.deepEqual(git('check-attr', 'eol', '--', ...scripts), scripts.map((name) => `${name}: eol: lf`));
});
