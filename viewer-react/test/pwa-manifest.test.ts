/**
 * What makes the viewer installable, checked against the files that ship: the manifest, the
 * head tags that point at it, the icons it declares, and what the service worker precaches.
 *
 * Chrome offers to install a site only when all of this holds, and says nothing when it does
 * not, so a manifest edited back to `display: browser`, an icon dropped or an offline page
 * that needs a file the worker never stored would otherwise go unnoticed until someone tried
 * to install it. The built bundle is checked separately, by loading it in Chrome and asking
 * `Page.getInstallabilityErrors` (see the PR that added this file).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isKillSwitch, serviceWorkerFiles } from '../scripts/check-pwa.mjs';
import { detectFormat } from '../src/interop/detectFormat.js';
import { parseRendererRequest } from '../src/renderers/rendererChoice.js';

const here = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const publicFile = (url: string) => here(`../public/${url.replace(/^\//, '')}`);
const read = (path: string) => readFileSync(path, 'utf8');

interface Icon {
  src: string;
  sizes: string;
  type?: string;
  purpose?: string;
}
interface Screenshot {
  src: string;
  sizes: string;
  form_factor?: string;
}
interface Manifest {
  id?: string;
  name?: string;
  short_name?: string;
  start_url?: string;
  scope?: string;
  display?: string;
  orientation?: string;
  theme_color?: string;
  background_color?: string;
  icons?: Icon[];
  screenshots?: Screenshot[];
  shortcuts?: { url: string; icons?: Icon[] }[];
  file_handlers?: { action: string; accept: Record<string, string[]> }[];
  pico_xr_button_selector?: string;
}

const manifest: Manifest = JSON.parse(read(publicFile('manifest.webmanifest')));
/** The one for /headset/, which the Quest app wraps. */
const headset: Manifest = JSON.parse(read(publicFile('headset/manifest.webmanifest')));
const indexHtml = read(here('../index.html'));
const headsetHtml = read(here('../headset/index.html'));
/**
 * With the kill switch as public/sw.js the worker has been retired on purpose (README: retire it):
 * it has no offline page, precache list or registration, so what only the real worker needs is
 * not required. The manifest and the head tags still are.
 */
const RETIRED = isKillSwitch(read(publicFile('sw.js')));

/** Width and height from a PNG's IHDR chunk. */
function pngSize(path: string) {
  const b = readFileSync(path);
  if (b.length < 24 || b.toString('latin1', 1, 4) !== 'PNG') return null;
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

/** Width and height from a WebP's header: lossy, lossless, or either with more in the file. */
function webpSize(path: string) {
  const b = readFileSync(path);
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WEBP') return null;
  switch (b.toString('latin1', 12, 16)) {
    case 'VP8 ': return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    case 'VP8L': return { width: 1 + (b.readUInt32LE(21) & 0x3fff), height: 1 + ((b.readUInt32LE(21) >>> 14) & 0x3fff) };
    default: return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
  }
}

const tags = (html: string, name: string) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => m[0]);
const attr = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ?? null;
const meta = (html: string, name: string) => tags(html, 'meta').find((t) => attr(t, 'name') === name);
const link = (html: string, rel: string) => tags(html, 'link').find((t) => attr(t, 'rel') === rel);

const purposes = (icon: Icon) => (icon.purpose ?? 'any').split(/\s+/);

/** A flat stylesheet as selector → property → value, with comments dropped (enough for offline.css). */
function rules(css: string) {
  const out = new Map<string, Map<string, string>>();
  for (const chunk of css.replace(/\/\*[\s\S]*?\*\//g, '').split('}')) {
    const open = chunk.lastIndexOf('{');
    if (open === -1) continue;
    const declarations = new Map<string, string>();
    for (const declaration of chunk.slice(open + 1).split(';')) {
      const colon = declaration.indexOf(':');
      if (colon > 0) declarations.set(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
    out.set(chunk.slice(0, open).trim().replace(/\s+/g, ' '), declarations);
  }
  return out;
}

describe('public/manifest.webmanifest', () => {
  it('is an installable standalone app named for the viewer', () => {
    expect(manifest.name).toBe('Companion Atlas');
    expect(manifest.short_name).toBe('Atlas');
    expect(manifest.display).toBe('standalone');
    // A stable identity that does not depend on start_url, and no orientation lock: a globe is
    // used in both, and on a tablet or a headset a lock is only a restriction.
    expect(manifest.id).toBe('/');
    expect(manifest.orientation).toBeUndefined();
  });

  it('starts inside its own scope', () => {
    expect(manifest.scope).toBe('/');
    expect(manifest.start_url!.startsWith(manifest.scope!)).toBe(true);
  });

  it('asks the computer only for files that Atlas can read, and opens them on the map', () => {
    for (const { action, accept } of manifest.file_handlers!) {
      expect(action.startsWith(manifest.scope!)).toBe(true);
      // A computer with a headset connected opens in the headset view, which cannot show a file.
      expect(parseRendererRequest(action.slice(action.indexOf('?'))).forced).toBe('cesium');
      const extensions = Object.values(accept).flat();
      expect(extensions).toEqual(expect.arrayContaining(['.kml', '.kmz', '.gpx', '.geojson']));
      for (const extension of extensions) expect(detectFormat(`map${extension}`, ''), extension).not.toBe('unknown');
    }
  });

  it('keeps its shortcuts inside its scope', () => {
    for (const { url } of manifest.shortcuts!) expect(url.startsWith(manifest.scope!), url).toBe(true);
  });

  // Chrome leaves out a picture whose size is not what the manifest says, or that is too long for its
  // width, and then shows the plain window. It says so nowhere.
  it('has pictures for the install window in the sizes it says, for a wide and a narrow screen', () => {
    const { screenshots = [] } = manifest;
    for (const { src, sizes } of screenshots) {
      const size = webpSize(publicFile(src)) ?? pngSize(publicFile(src));
      expect(size && `${size.width}x${size.height}`, `${src} is not ${sizes}`).toBe(sizes);
      const [short, long] = [size!.width, size!.height].sort((a, b) => a - b);
      expect(long! / short!, src).toBeLessThanOrEqual(2.3);
    }
    if (screenshots.length) expect(new Set(screenshots.map((s) => s.form_factor))).toEqual(new Set(['wide', 'narrow']));
  });
});

describe('public/headset/manifest.webmanifest', () => {
  it('is an app of its own that keeps to the headset page', () => {
    expect(headset.id).toBe('/headset/');
    expect(headset.scope).toBe('/headset/');
    expect(headset.start_url).toBe('/headset/');
    expect(headset.name).toBe(manifest.name);
  });

  it('names a button that is there to press, with a connection and without one', () => {
    // PICO's browser presses it to go into VR.
    const id = headset.pico_xr_button_selector!.replace(/^#/, '');
    expect(read(here('../src/renderers/xr/HeadsetApp.tsx'))).toContain(`id="${id}"`);
    if (!RETIRED) expect(read(publicFile('offline/headset/index.html'))).toContain(`id="${id}"`);
  });
});

describe.each([['the main manifest', manifest], ['the headset manifest', headset]])('the icons of %s', (_name, { icons = [], shortcuts = [] }) => {
  it('are 192 and 512 for any purpose and a 512 maskable one', () => {
    expect(icons.some((i) => i.sizes === '192x192' && purposes(i).includes('any'))).toBe(true);
    expect(icons.some((i) => i.sizes === '512x512' && purposes(i).includes('any'))).toBe(true);
    expect(icons.some((i) => i.sizes === '512x512' && purposes(i).includes('maskable'))).toBe(true);
  });

  it('are real PNGs of the size it says', () => {
    for (const icon of [...icons, ...shortcuts.flatMap((shortcut) => shortcut.icons ?? [])]) {
      const path = publicFile(icon.src);
      expect(existsSync(path), `${icon.src} is not in public/`).toBe(true);
      const size = pngSize(path);
      expect(size, `${icon.src} is not a PNG`).not.toBeNull();
      expect(`${size!.width}x${size!.height}`, `${icon.src} is not ${icon.sizes}`).toBe(icon.sizes);
      expect(icon.type).toBe('image/png');
    }
  });
});

describe('the manifest links', () => {
  // Without the attribute a browser asks for a manifest with no cookies, even on the same site. The
  // Hub's sign-in then answers in its place, and Atlas cannot be installed.
  it.each([
    ['index.html', indexHtml, '/manifest.webmanifest'],
    ['headset/index.html', headsetHtml, '/headset/manifest.webmanifest'],
  ])('%s sends its sign-in along', (_name, html, href) => {
    const tag = link(html, 'manifest') ?? '';
    expect(attr(tag, 'href')).toBe(href);
    expect(attr(tag, 'crossorigin')).toBe('use-credentials');
  });
});

describe('index.html', () => {
  it('has a 180x180 apple-touch-icon, the one iOS uses for the home screen', () => {
    const href = attr(link(indexHtml, 'apple-touch-icon') ?? '', 'href');
    expect(href).toBeTruthy();
    expect(pngSize(publicFile(href!))).toEqual({ width: 180, height: 180 });
  });

  it('labels the home-screen icon with the short name and opts in to running as an app', () => {
    expect(attr(meta(indexHtml, 'apple-mobile-web-app-title') ?? '', 'content')).toBe(manifest.short_name);
    expect(attr(meta(indexHtml, 'mobile-web-app-capable') ?? '', 'content')).toBe('yes');
    expect(attr(meta(indexHtml, 'apple-mobile-web-app-capable') ?? '', 'content')).toBe('yes');
  });

  it('keeps viewport-fit=cover and does not lock zoom', () => {
    const viewport = attr(meta(indexHtml, 'viewport') ?? '', 'content') ?? '';
    expect(viewport).toContain('viewport-fit=cover');
    expect(viewport).not.toMatch(/user-scalable\s*=\s*no|maximum-scale/);
  });
});

describe('the colours', () => {
  const require = createRequire(import.meta.url);
  const tokens = read(require.resolve('@companionintelligence/tokens/tokens.css'));
  const dark = /\.dark\s*\{([^}]*)\}/.exec(tokens)?.[1] ?? '';
  const token = (name: string) => new RegExp(`(?<![\\w-])${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(dark)?.[1];
  const darkBackground = token('--background');

  it('are the canon dark background the app paints, taken from the token, not retyped', () => {
    // src/theme/atlas.css: --atlas-bg is --background, and body paints --atlas-bg.
    expect(read(here('../src/theme/atlas.css'))).toMatch(/--atlas-bg:\s*var\(--background\)/);
    expect(darkBackground).toBeTruthy();
    expect(manifest.theme_color).toBe(darkBackground);
    expect(manifest.background_color).toBe(darkBackground);
  });

  it('are the same in the page head, so the title bar does not change colour when the manifest loads', () => {
    expect(attr(meta(indexHtml, 'theme-color') ?? '', 'content')).toBe(manifest.theme_color);
    expect(attr(meta(headsetHtml, 'theme-color') ?? '', 'content')).toBe(headset.theme_color);
    expect(headset.theme_color).toBe(manifest.theme_color);
    expect(headset.background_color).toBe(manifest.background_color);
  });

  it.skipIf(RETIRED)('are the same in the offline pages', () => {
    for (const page of ['offline/index.html', 'offline/headset/index.html']) {
      expect(attr(meta(read(publicFile(page)), 'theme-color') ?? '', 'content'), page).toBe(manifest.theme_color);
    }
  });

  it.skipIf(RETIRED)('are the canon dark values in the offline stylesheet too, which is copied to dist/ as it is and cannot import tokens', () => {
    // offline.css has the dark theme written out, so read the same four values back from the
    // token layer: a token change then fails here instead of leaving the offline page behind.
    const offline = rules(read(publicFile('offline/offline.css')));

    expect(offline.get('body')?.get('background')).toBe(manifest.background_color);
    expect(offline.get('body')?.get('background')).toBe(token('--background'));
    expect(offline.get('body')?.get('color')).toBe(token('--foreground'));
    expect(offline.get('.retry')?.get('background')).toBe(token('--primary'));
    expect(offline.get('.retry')?.get('color')).toBe(token('--primary-foreground'));
    // The hover and focus states reuse the foreground colour.
    expect(offline.get('.retry:hover')?.get('background')).toBe(token('--foreground'));
    expect(offline.get('.retry:focus-visible')?.get('outline')).toContain(token('--foreground'));
  });
});

describe.skipIf(RETIRED)('public/sw.js and the offline pages', () => {
  const { offline: offlineUrl, precache } = serviceWorkerFiles(read(publicFile('sw.js')));

  /** A path that ends in / is that folder's index.html. */
  const fileFor = (url: string) => (url.endsWith('/') ? `${url}index.html` : url);

  it('precaches the offline page and only files that exist', () => {
    expect(offlineUrl).toBe('/offline/');
    expect(precache).toContain(offlineUrl);
    for (const url of precache) expect(existsSync(publicFile(fileFor(url))), `${url} is not in public/`).toBe(true);
  });

  it('serves the offline pages from folders, not .html files, so no host redirects them', () => {
    // Cloudflare Pages and Workers assets answer /offline.html with a redirect to /offline, and
    // a redirected response cannot be used for a navigation.
    for (const url of precache) expect(url).not.toMatch(/\.html$/);
  });

  // They are shown at other addresses than their own, so a relative one would lead elsewhere.
  it.each(['offline/index.html', 'offline/headset/index.html'])('gives %s nothing to fetch that the worker has not stored', (file) => {
    const page = read(publicFile(file));
    const wanted = [
      ...tags(page, 'link').map((t) => attr(t, 'href')),
      ...tags(page, 'img').map((t) => attr(t, 'src')),
      ...tags(page, 'script').map((t) => attr(t, 'src')),
    ];
    expect(wanted.length).toBeGreaterThan(0);
    for (const url of wanted) expect(precache, `${url} is used by ${file} but not precached`).toContain(url);
    expect(attr(meta(page, 'robots') ?? '', 'content')).toBe('noindex');
  });

  it('is a page with no script, except where a page cannot be seen', () => {
    expect(read(publicFile('offline/index.html'))).not.toMatch(/<script\b/i);
  });
});

describe('where the viewer is served from', () => {
  it('listens for the install prompt in the entry bundle before loading either renderer', () => {
    expect(read(here('../src/main.tsx'))).toContain("import './pwa/install.js'");
  });

  it('registers the worker from the bundle, not from an inline script in the page', () => {
    // Retiring the worker deletes the registration from main.tsx on purpose (README: retire it), so
    // with the kill switch as public/sw.js the call may be there or not.
    if (!RETIRED) {
      expect(read(here('../src/main.tsx'))).toMatch(/import \{ registerServiceWorker \} from '\.\/pwa\/registerServiceWorker\.js'/);
      expect(read(here('../src/main.tsx'))).toMatch(/^registerServiceWorker\(\);$/m);
    }
    expect(indexHtml).not.toMatch(/serviceWorker/);
  });

  // viewer-react/Dockerfile writes nginx's config with printf, so these read that text.
  const dockerfile = read(here('../Dockerfile'));
  const nginxConf = (/^RUN printf '(server \{[^']*)'/m.exec(dockerfile)?.[1] ?? '').replace(/\\n/g, '\n');

  it('has browsers ask for the worker, the pages and the map engine again in the container image', () => {
    // In the server block it holds for every location without a header of its own. Without it a browser
    // may keep the old Atlas for a tenth of the files' age.
    expect(nginxConf).toMatch(/^ {2}add_header Cache-Control "no-cache";$/m);
    const kept = nginxConf.split('\n').filter((line) => /^ {2}location .*Cache-Control/.test(line));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toContain('location ^~ /assets/');
  });

  it('serves the manifest as a manifest from the container image, which stock nginx would not', () => {
    // nginx's stock mime.types has no .webmanifest entry, so the file would go out as
    // application/octet-stream. default_type fills in only when no extension matches, and a
    // `types { }` block would replace the whole inherited table, so it is a location rule.
    expect(dockerfile).toMatch(/location = \/manifest\.webmanifest \{ default_type application\/manifest\+json; \}/);
    expect(nginxConf).not.toMatch(/^\s*types\s*\{/m);
  });

  it('writes an nginx config with balanced braces and the manifest ahead of the catch-all', () => {
    expect(nginxConf).toContain('server {');
    expect(nginxConf.split('{')).toHaveLength(nginxConf.split('}').length);
    const at = (needle: string) => nginxConf.indexOf(needle);
    expect(at('location = /manifest.webmanifest')).toBeGreaterThan(-1);
    expect(at('location / {')).toBeGreaterThan(at('location = /manifest.webmanifest'));
  });
});
