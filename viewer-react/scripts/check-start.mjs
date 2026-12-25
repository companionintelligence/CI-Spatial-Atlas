/** Opens the built site in Chrome and waits until the globe draws, on the map page and on the VR page. The tests
 * use no browser, so they can pass for a site that never gets that far.
 *
 * Run it after `npm run build`: `node viewer-react/scripts/check-start.mjs [folder of the built site]`.
 * It loads nothing from the network. The site needs the maps that Atlas has by default, so build it without a key.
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
// This server answers with the map where a page is missing, so each page is known by what is in it.
for (const [path, view] of [['/?renderer=cesium', '.cesium-widget'], ['/headset/', 'main.headset']]) {
  const page = await browser.newPage();
  const errors = new Set();
  // What nothing caught, and what Atlas and Three.js only report: the VR page tells of a failed globe inside the 3D scene.
  let failures = 0;
  page.on('pageerror', (error) => { failures++; errors.add(error.message); });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    errors.add(message.text());
    if (/^(\[(atlas|cesium)|THREE\.)/.test(message.text())) failures++;
  });
  const start = Date.now();
  // A globe that draws asks for its satellite pictures. Then 5 s more, for what goes wrong after the start.
  const started = await Promise.all([
    page.waitForRequest(/^https:\/\/tiles\.maps\.eox\.at\//, { timeout: 60_000 }),
    page.goto(`http://127.0.0.1:${port}${path}`, { waitUntil: 'domcontentloaded' }),
  ]).then(() => page.waitForTimeout(5_000))
    .then(async () => await page.locator(view).count() && !await page.locator('.atlas-boot').count() && !failures, () => false);
  console.log(`${path} ${started ? 'starts' : 'DOES NOT START'} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  if (!started) {
    process.exitCode = 1;
    console.error(`  ${(await page.innerText('body')).replace(/\s+/g, ' ').trim().slice(0, 200)}`);
    for (const error of errors) console.error(`  ${error.slice(0, 300)}`);
  }
  // Two globes at once are too much for a computer that draws in software.
  await page.close();
}
await browser.close();
await site.close();
