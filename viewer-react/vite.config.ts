import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cesiumOnDemand, controllerModels, hoverForPointers, licenceNotices, withoutHeadsetEmulator } from './scripts/build-plugins.js';
import { assertPwa } from './scripts/check-pwa.mjs';
import { contentSecurityPolicy } from './scripts/content-security-policy.mjs';

// Resolve Cesium wherever it lives — under npm-workspace hoisting it lands in the
// repo-root node_modules, not viewer-react/node_modules, and vite-plugin-cesium's
// default `node_modules/cesium/Build/Cesium` path then misses the runtime assets.
const require = createRequire(import.meta.url);
const cesiumDir = path.dirname(require.resolve('cesium/package.json'));
const { version } = require('./package.json') as { version: string };
// vite-plugin-cesium uses cesiumBuildRootPath for dev-serve and cesiumBuildPath
// for the production asset copy — both must point at the resolved Cesium.
const cesiumBuildRootPath = path.join(cesiumDir, 'Build');
const cesiumBuildPath = path.join(cesiumDir, 'Build', 'Cesium');

// Resium/Cesium + React. `vite-plugin-cesium` copies Cesium's static assets and
// sets CESIUM_BASE_URL; `@vitejs/plugin-react` enables JSX/Fast Refresh.
// Dev-only proxy to Companion Memory (CI-Server). Point it at a running server
// with VITE_DEV_MEMORY_PROXY (e.g. http://localhost:8642), then load Atlas with
// `?memory=/memory/api` so requests go to this origin and Vite forwards them.
//
// Why a proxy rather than calling CI-Server directly: CI-Server's
// CORS_ALLOWED_ORIGINS defaults to empty, so a cross-origin browser call from
// :4174 fails preflight, and a wildcard is invalid once credentials are in play
// (client.ts sends `credentials: 'include'`). Proxying makes the browser request
// same-origin — no preflight at all — and preserves request metadata. CI-Server's
// guarded GraphQL path still requires a bearer/API key; the viewer obtains a
// scoped bearer with its in-viewer sign-in flow.
const memoryProxyTarget = process.env.VITE_DEV_MEMORY_PROXY;
// Vite rejects non-local Host headers by default. Keep hostname access
// explicit rather than opening every host, so a developer can expose the
// viewer over Tailscale with `VITE_DEV_ALLOWED_HOSTS=machine.tailnet.ts.net`.
const devAllowedHosts = (process.env.VITE_DEV_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((host) => host.trim())
  .filter(Boolean);

/** The two pages of this build: Atlas, and Atlas in VR (src/renderers/xr/headsetMain.tsx). */
const page = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const PAGES = { index: page('index.html'), headset: page('headset/index.html') };

/**
 * One stylesheet for the map and the headset's flat page, in the order its rules were written for:
 * the base, each component, then clarity.css. Split by view, the order would follow the split.
 * What /headset/ needs stays out of it: the design tokens, and the styles beside its code.
 */
const stylesheet = (id: string) =>
  // The last "src" of the address: the repository can lie in a folder of that name.
  /\/src\/(?!theme\/theme\.css|renderers\/xr\/|.*\/src\/).+\.css$/.test(id) ? 'styles' : undefined;

/**
 * The build inlines every `VITE_*` value into the JavaScript it writes, and that file is public:
 * anyone who loads the page can read it. A Memory token or API key set at build time is therefore
 * handed to every visitor. Refuse that for a build unless the owner names it on purpose with
 * ATLAS_BUNDLE_MEMORY_CREDENTIALS=1 (the demo and private-server builds in DISCOVERY.md). The
 * supported way to give a visitor a Memory credential is their own sign-in, and the store builds
 * leave both variables unset.
 */
const BUNDLED_MEMORY_CREDENTIALS = ['VITE_MEMORY_TOKEN', 'VITE_MEMORY_API_KEY'] as const;

function refuseBundledMemoryCredentials(mode: string): void {
  const fromFiles = loadEnv(mode, process.cwd(), 'VITE_');
  const bundled = BUNDLED_MEMORY_CREDENTIALS.filter((name) => {
    const value = process.env[name] ?? fromFiles[name] ?? '';
    return value.trim() !== '';
  });
  if (bundled.length === 0 || process.env.ATLAS_BUNDLE_MEMORY_CREDENTIALS === '1') return;
  throw new Error(
    `Refusing to build: ${bundled.join(' and ')} would be written into the public bundle. ` +
      'Remove them, or set ATLAS_BUNDLE_MEMORY_CREDENTIALS=1 if this build is meant to carry them.',
  );
}

/**
 * Fail the production build when the installable-app files disagree: public/sw.js against the
 * files it precaches, and the worker, those files and the registration in the built output
 * (scripts/check-pwa.mjs, which says what is checked and what the kill switch is excused from).
 * It is a plugin so that every path to a build runs it: `npm run build`, the Docker image and
 * the deploy workflow all go through `vite build`.
 */
function pwaCheck(): Plugin {
  let publicDir = '';
  let outDir: string | null = null;
  let written = false;
  return {
    name: 'ci-atlas-pwa-check',
    apply: 'build',
    configResolved(config) {
      publicDir = config.publicDir;
      outDir = config.build.ssr ? null : path.resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      written = true;
    },
    closeBundle() {
      // A build that failed has no output to check, and its own error is the one to show.
      if (outDir && written) assertPwa({ publicDir, dist: outDir });
    },
  };
}

// Mark the bundled document so iOS can choose the private launch screen before
// creating a WebKit view. The web client already reads this same marker.
function localOnlyDocument(env: Record<string, string>): Plugin | false {
  const enabled = [process.env.CI_LOCAL_ONLY, env.VITE_CI_LOCAL_ONLY].some((flag) =>
    /^(1|true|on|yes|enabled)$/i.test(flag?.trim() ?? ''),
  );
  return enabled && {
    name: 'ci-local-only-document',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { name: 'ci-local-only', content: 'true' }, injectTo: 'head-prepend' }],
  };
}

export default defineConfig(({ command, mode }) => {
  if (command === 'build') refuseBundledMemoryCredentials(mode);

  return {
    // Shown in About Atlas.
    define: { __ATLAS_VERSION__: JSON.stringify(version) },
    css: { postcss: { plugins: [hoverForPointers()] } },
    // The oldest browsers the code works in. The phone apps ask for the same (mobile/README.md).
    build: {
      target: ['safari16.4', 'chrome111', 'firefox121', 'edge111'],
      rollupOptions: { input: PAGES, output: { manualChunks: stylesheet } },
    },
    // pwaCheck() stays last so it checks the output after every other plugin has had its say.
    plugins: [
      react(),
      cesiumOnDemand({ cesiumBuildRootPath, cesiumBuildPath }),
      withoutHeadsetEmulator(),
      controllerModels(),
      licenceNotices(),
      contentSecurityPolicy(),
      localOnlyDocument(loadEnv(mode, process.cwd(), 'VITE_')),
      pwaCheck(),
    ],
    server: {
      host: '127.0.0.1',
      port: Number(process.env.PORT) || 4174,
      allowedHosts: devAllowedHosts.length > 0 ? devAllowedHosts : undefined,
      proxy: memoryProxyTarget
        ? {
            '/memory': {
              target: memoryProxyTarget,
              changeOrigin: true,
              // Keep the browser's address visible through a nested dev proxy.
              // CI-Server binds sessions to IP + user-agent; without forwarding
              // this hop, a login on the Companion UI and a read from Atlas look
              // like two different clients and the viewer reports Unauthorized.
              xfwd: true,
              rewrite: (p) => p.replace(/^\/memory/, ''),
            },
          }
        : undefined,
    },
  };
});
