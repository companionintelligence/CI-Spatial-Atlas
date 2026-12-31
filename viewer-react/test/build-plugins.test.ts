/** What a build leaves out, and what it adds (scripts/build-plugins.ts). */
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePath, preprocessCSS, resolveConfig, type Plugin } from 'vite';
import { controllerModelFiles, hoverForPointers, licenceNotices, withoutHeadsetEmulator } from '../scripts/build-plugins.js';

const require = createRequire(import.meta.url);

describe('the emulated headset', () => {
  const plugin = withoutHeadsetEmulator() as Plugin & {
    resolveId: (source: string, importer?: string) => string | null;
    load: (id: string) => string | null;
  };
  const store = path.join(path.dirname(require.resolve('@pmndrs/xr')), 'store.js');

  it('is still where this looks for it', () => {
    // Moved or renamed in an update, it would be back in every build without a word.
    expect(readFileSync(store, 'utf8')).toContain("import('./emulate.js')");
    expect(statSync(path.join(path.dirname(store), 'emulate.js')).isFile()).toBe(true);
  });

  it('is an empty module in a build, and nothing else is', () => {
    const id = plugin.resolveId('./emulate.js', normalizePath(store));
    expect(id).toBeTruthy();
    expect(plugin.load(id!)).toContain('export const emulate');
    expect(plugin.resolveId('./store.js', normalizePath(store))).toBeNull();
    expect(plugin.resolveId('./emulate.js', '/project/src/emulate-something.js')).toBeNull();
    expect(plugin.load(store)).toBeNull();
    expect(plugin.apply).toBe('build');
  });
});

describe('hover styles', () => {
  const styles = async (css: string) => {
    const config = await resolveConfig({ configFile: false, logLevel: 'silent', css: { postcss: { plugins: [hoverForPointers()] } } }, 'build');
    return (await preprocessCSS(css, '/atlas/test.css', config)).code.replace(/\s+/g, ' ').trim();
  };

  // A finger leaves :hover on what it tapped, so a closed panel's button went on looking pressed.
  it('apply only where a pointer can hover', async () => {
    expect(await styles('.a:hover { color: red; } .b { color: blue; } .c:hover { color: tan; }')).toBe(
      '@media (hover: hover) { .a:hover { color: red; } } .b { color: blue; } @media (hover: hover) { .c:hover { color: tan; } }');
  });

  it('leave the rest of their selectors for everybody', async () => {
    expect(await styles('.a button:is(:hover, [aria-pressed=true]), .b[open], .c:hover:not(:disabled) { color: red; }')).toBe(
      '.a button:is([aria-pressed=true]), .b[open] { color: red; } ' +
      '@media (hover: hover) { .a button:is(:hover, [aria-pressed=true]), .b[open], .c:hover:not(:disabled) { color: red; } }');
    expect(await styles('.a:is(:hover:not(:disabled), :focus-visible:not(:disabled)) { color: red; }')).toContain(
      '.a:is(:focus-visible:not(:disabled)) { color: red; } @media');
    expect(await styles(':is(.a, .b):is(:hover, :hover svg) { color: red; }')).toMatch(/^@media/);
  });

  it('are left alone where they already ask for such a pointer', async () => {
    const css = '@media (hover: hover) { .a:hover { color: red; } }';
    expect(await styles(css)).toBe(css);
  });
});

describe('the controller models', () => {
  const files = controllerModelFiles();
  const json = (name: string) => JSON.parse(String(files.get(name))) as Record<string, any>;
  const profiles = Object.entries(json('profilesList.json')) as [string, { path: string }][];

  it('cover the headsets Atlas is made for, a stand-in for the others, and hands', () => {
    expect(profiles.map(([id]) => id)).toEqual(expect.arrayContaining([
      'meta-quest-touch-plus', 'pico-4', 'generic-trigger-squeeze-thumbstick', 'generic-hand',
    ]));
  });

  it('are whole: every profile, and the model of every hand it can be in', () => {
    for (const [id, { path: profile }] of profiles) {
      const layouts = json(profile).layouts as Record<string, { assetPath: string }>;
      expect(Object.keys(layouts), id).toEqual(expect.arrayContaining(['left', 'right', 'none']));
      for (const { assetPath } of Object.values(layouts)) {
        const model = files.get(`${id}/${assetPath}`) as Uint8Array | undefined;
        expect(Buffer.from(model ?? []).subarray(0, 4).toString('latin1'), `${id}/${assetPath}`).toBe('glTF');
      }
    }
  });

  it('come with their licence, and stay small enough to ship in an app', () => {
    expect(String(files.get('LICENSE.md'))).toMatch(/MIT/);
    const bytes = [...files.values()].reduce((sum, file) => sum + Buffer.byteLength(file), 0);
    expect(bytes).toBeLessThan(5_500_000);
  });
});

describe('the licence notices of a phone or desktop app', () => {
  const plugin = licenceNotices() as Plugin & {
    configResolved: (config: { root: string; build: { outDir: string } }) => void;
    writeBundle: () => void;
  };
  let dir: string;
  const build = () => {
    plugin.configResolved({ root: dir, build: { outDir: 'dist' } });
    plugin.writeBundle();
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'atlas-notices-'));
    vi.stubEnv('ATLAS_NOTICES_DIR', dir);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  });

  it('are the fuller ones made for it', () => {
    writeFileSync(path.join(dir, 'THIRD-PARTY-NOTICES.txt'), 'everything in the app');
    writeFileSync(path.join(dir, 'LICENSE.md'), 'ours');
    build();
    expect(readdirSync(path.join(dir, 'dist/licenses')).sort()).toEqual(['LICENSE.md', 'THIRD-PARTY-NOTICES.txt']);
    expect(readFileSync(path.join(dir, 'dist/licenses/THIRD-PARTY-NOTICES.txt'), 'utf8')).toBe('everything in the app');
  });

  it('stop the build when they were not made', () => {
    expect(build).toThrow(/THIRD-PARTY-NOTICES\.txt/);
  });
});
