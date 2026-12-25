/** Opens the built site in Chrome and waits until Atlas has replaced its loading screen, on the map page and on the
 * VR page. The tests use no browser, so they can pass for a site that never gets past that screen.
 *
 * Run it after `npm run build`: `node viewer-react/scripts/check-start.mjs [folder of the built site]`.
 * It loads nothing from the network.
 */
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const site = await preview({
  root, logLevel: 'warn',
  build: { outDir: process.argv[2] ? resolve(process.argv[2]) : 'dist' },
  preview: { host: '127.0.0.1', port: 0 },
});
const { port } = site.httpServer.address();
const browser = await chromium.launch({
  channel: 'chrome',
  // A machine without a graphics card draws the globe in software.
  args: ['--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
});
for (const path of ['/?renderer=cesium', '/headset/']) {
  const page = await browser.newPage();
  const errors = new Set();
  page.on('pageerror', (error) => errors.add(error.message));
  const start = Date.now();
  await page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'domcontentloaded' });
  const started = await page.waitForFunction(() => {
    const text = document.getElementById('root')?.innerText.trim();
    return !!text && !text.includes('Loading Companion Atlas');
  }, null, { timeout: 60_000 }).then(() => true, () => false);
  console.log(`${path} ${started ? 'starts' : 'DOES NOT START'} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  if (started) continue;
  process.exitCode = 1;
  for (const error of errors) console.error(`  ${error}`);
}
await browser.close();
await site.close();
