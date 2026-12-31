// What the two images need from this repository: start scripts that their /bin/sh can read, and a web
// server that writes nobody's address into a log. Run with `npm run test:ci`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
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

test('the viewer image logs no visit, because a link can have a token in its query', () => {
  const dockerfile = readFileSync(path.join(ROOT, 'viewer-react/Dockerfile'), 'utf8').replaceAll('\r\n', '\n');
  const server = /printf 'server \{([^']*)' > \/etc\/nginx\/conf\.d\/default\.conf/.exec(dockerfile)[1];
  for (const log of ['access_log', 'log_not_found']) {
    assert.match(server, new RegExp(`^  ${log} off;`, 'm'), `${log} is off for every location`);
    assert.doesNotMatch(server, new RegExp(`${log} (?!off;)`), `no location turns ${log} on again`);
  }
});
