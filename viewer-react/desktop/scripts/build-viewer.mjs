// The web build that Tauri packs into the app. `npm run notices` has just listed the licences of
// everything in the app, web packages and Rust crates alike, and the viewer's About screen shows
// that list. Without it, `vite build` would make one of the web packages only.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const { status } = spawnSync('npm run build -w @companion-atlas/viewer-react', {
  cwd: fileURLToPath(new URL('../../..', import.meta.url)),
  env: { ...process.env, ATLAS_NOTICES_DIR: fileURLToPath(new URL('../src-tauri/notices', import.meta.url)) },
  shell: true,
  stdio: 'inherit',
});
process.exitCode = status ?? 1;
