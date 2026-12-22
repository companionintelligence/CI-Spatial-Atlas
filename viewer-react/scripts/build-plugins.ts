// The Vite plugins of this build that are more than a line. vite.config.ts puts them together.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CSSOptions, Plugin } from 'vite';
import cesium from 'vite-plugin-cesium';

const require = createRequire(import.meta.url);

/**
 * Cesium, without the script and stylesheet the plugin writes into every page. They are most of what
 * Atlas downloads and a headset never draws with them, so src/cesiumRuntime.ts loads them for a map.
 */
export function cesiumOnDemand(options: Parameters<typeof cesium>[0]): Plugin {
  return { ...cesium(options), transformIndexHtml: undefined };
}

/**
 * @pmndrs/xr brings an emulated headset with six rooms around it, about 6 MB that only a developer
 * can use. A build gets an empty module in its place; `npm run dev` keeps it.
 */
export function withoutHeadsetEmulator(): Plugin {
  const EMPTY = '\0atlas:no-headset-emulator';
  return {
    name: 'ci-atlas-no-headset-emulator',
    apply: 'build',
    enforce: 'pre',
    resolveId(source, importer) {
      return source === './emulate.js' && importer?.includes('/@pmndrs/xr/') ? EMPTY : null;
    },
    load(id) {
      return id === EMPTY ? 'export const emulate = () => undefined;' : null;
    },
  };
}

// ---- hover styles ---------------------------------------------------------------

type PostcssPlugins = NonNullable<Exclude<NonNullable<CSSOptions['postcss']>, string>['plugins']>;

/** The part of a selector that applies without hovering, if any. */
function withoutHover(selector: string): string | undefined {
  const rest = selector.replace(/:is\(((?:[^()]|\([^()]*\))*)\)/g, (_list, items: string) => {
    const kept = items.split(/,(?![^(]*\))/).map((item) => item.trim()).filter((item) => !item.includes(':hover'));
    return kept.length ? `:is(${kept.join(', ')})` : ':hover';
  });
  return rest.includes(':hover') ? undefined : rest;
}

/**
 * Hover styles only for a pointer that can hover.
 *
 * A finger leaves `:hover` on what it tapped until it taps something else, so the button of a panel
 * that had just closed went on looking pressed. Each such rule moves into `@media (hover: hover)`.
 * Its other selectors, `[aria-pressed=true]` for one, still apply everywhere.
 */
export function hoverForPointers(): PostcssPlugins[number] {
  return {
    postcssPlugin: 'atlas-hover-for-pointers',
    Once(root, { AtRule }) {
      const media = '(hover: hover)';
      root.walkRules(/:hover/, (rule) => {
        const { parent } = rule;
        if (parent?.type === 'atrule' && 'params' in parent && parent.params === media) return;
        const everywhere = rule.selectors.map(withoutHover).filter((selector) => selector !== undefined);
        if (everywhere.length) rule.before(rule.clone({ selectors: everywhere }));
        const query = new AtRule({ name: 'media', params: media });
        rule.before(query);
        query.append(rule);
      });
    },
  };
}

// ---- controller models ----------------------------------------------------------

/**
 * The controllers Atlas draws: Quest 3 and 3S, PICO 4, one that stands in for every other
 * controller, and hands. The whole package is nearly 100 MB.
 */
export const CONTROLLER_PROFILES = [
  'meta-quest-touch-plus',
  'pico-4',
  'generic-trigger-squeeze-thumbstick',
  'generic-hand',
] as const;

/** Where the site serves them (src/renderers/xr/xrStore.ts asks here). */
const CONTROLLER_MODELS_URL = '/xr/profiles/';

interface Profile {
  layouts: Record<string, { assetPath: string }>;
}

/** Every file to serve under /xr/profiles/, by name. */
export function controllerModelFiles(): Map<string, string | Uint8Array> {
  const root = path.dirname(require.resolve('@webxr-input-profiles/assets/package.json'));
  const files = new Map<string, string | Uint8Array>([
    [
      'profilesList.json',
      JSON.stringify(Object.fromEntries(CONTROLLER_PROFILES.map((id) => [id, { path: `${id}/profile.json` }]))),
    ],
    ['LICENSE.md', readFileSync(path.join(root, 'LICENSE.md'))],
  ]);
  for (const id of CONTROLLER_PROFILES) {
    const dir = path.join(root, 'dist/profiles', id);
    const profile = JSON.parse(readFileSync(path.join(dir, 'profile.json'), 'utf8')) as Profile;
    // A controller that does not say which hand holds it is drawn as a right one.
    profile.layouts.none = profile.layouts.right;
    files.set(`${id}/profile.json`, JSON.stringify(profile));
    for (const { assetPath } of Object.values(profile.layouts)) {
      files.set(`${id}/${assetPath}`, readFileSync(path.join(dir, assetPath)));
    }
  }
  return files;
}

/** Serves the controller models from Atlas itself, so a headset asks no other site for them. */
export function controllerModels(): Plugin {
  return {
    name: 'ci-atlas-controller-models',
    generateBundle() {
      for (const [name, source] of controllerModelFiles()) {
        this.emitFile({ type: 'asset', fileName: `${CONTROLLER_MODELS_URL.slice(1)}${name}`, source });
      }
    },
    configureServer({ middlewares }) {
      let files: ReturnType<typeof controllerModelFiles> | undefined;
      middlewares.use(CONTROLLER_MODELS_URL, (request, response, next) => {
        files ??= controllerModelFiles();
        const file = files.get((request.url ?? '').replace(/^\/|\?.*$/g, ''));
        if (file === undefined) return next();
        response.end(file);
      });
    },
  };
}

// ---- licence notices --------------------------------------------------------------

const NOTICES = ['THIRD-PARTY-NOTICES.txt', 'LICENSE.md'];
const NOTICES_SCRIPT = fileURLToPath(new URL('../../scripts/third-party-notices.mjs', import.meta.url));

/**
 * Writes the licences of everything in the bundle to licenses/ in the output. The phone and desktop
 * builds put more in their apps than this bundle, and the website lists the Quest package too: they
 * make fuller notices first and name the folder in ATLAS_NOTICES_DIR.
 */
export function licenceNotices(): Plugin {
  let out = '';
  return {
    name: 'ci-atlas-licence-notices',
    apply: 'build',
    configResolved(config) {
      out = path.resolve(config.root, config.build.outDir, 'licenses');
    },
    writeBundle() {
      const ready = process.env.ATLAS_NOTICES_DIR;
      if (ready) {
        mkdirSync(out, { recursive: true });
        for (const name of NOTICES) copyFileSync(path.join(ready, name), path.join(out, name));
        return;
      }
      const { status, error } = spawnSync(process.execPath, [NOTICES_SCRIPT, '--scope', 'web', '--out', out], { stdio: 'inherit' });
      if (error || status !== 0) this.error(`the licence notices could not be written${error ? `: ${error.message}` : ''}`);
    },
  };
}
