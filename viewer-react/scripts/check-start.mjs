/** Opens the built site in Chrome and waits until the globe draws, on the map page and on the VR page. The tests
 * use no browser, so they can pass for a site that never gets that far.
 *
 * Run it after `npm run build`: `node viewer-react/scripts/check-start.mjs [folder of the built site]`.
 * ATLAS_BROWSER_CHANNEL=msedge uses Edge, which every Windows PC has.
 * Nothing reaches the network. One picture of the site stands in for all of the satellite map, and other
 * addresses do not answer, so a site that was built with keys has to start without the maps behind them.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { preview } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const folder = process.argv[2] ? resolve(process.argv[2]) : resolve(root, 'dist');
const picture = await readFile(resolve(folder, 'cesium/Assets/Textures/NaturalEarthII/0/0/0.jpg'));
const site = await preview({
  root, logLevel: 'warn',
  build: { outDir: folder },
  preview: { host: '127.0.0.1', port: 0 },
});
const home = `http://127.0.0.1:${site.httpServer.address().port}`;
/** Esri's are there instead of EOX's in a build with a key for them. */
const satellite = /^https:\/\/(tiles\.maps\.eox\.at|ibasemaps-api\.arcgis\.com)\//;
const elsewhere = /^https?:\/\/(?!127\.0\.0\.1)/;
const browser = await chromium.launch({
  channel: process.env.ATLAS_BROWSER_CHANNEL || 'chrome',
  // A machine without a graphics card draws the globe in software.
  args: ['--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
});
// This server answers with the map where a page is missing, so each page is known by what is in it. The map has
// Atlas's own sky, which gives way to Cesium's without a word when it cannot be built.
for (const [path, view] of [['/?renderer=cesium', '[data-sky="physical"] .cesium-widget'], ['/headset/', 'main.headset']]) {
  const page = await browser.newPage();
  await page.route(satellite, (route) => route.fulfill({
    body: picture, contentType: 'image/jpeg', headers: { 'access-control-allow-origin': '*' },
  }).catch(() => {})); // The page has closed.
  // Atlas leaves its sky out where a computer draws in software, as GitHub's do. Here it has to draw.
  await page.addInitScript(() => {
    const read = WebGL2RenderingContext.prototype.getParameter;
    WebGL2RenderingContext.prototype.getParameter = function (name) {
      return name === 0x9246 ? 'a graphics card' : read.call(this, name); // UNMASKED_RENDERER_WEBGL
    };
  });

  const errors = new Set();
  const failure = Promise.withResolvers();
  page.on('pageerror', (error) => { errors.add(error.message); failure.resolve(false); });
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    errors.add(message.text());
    // An address elsewhere that does not answer is no fault of the site.
    if (!elsewhere.test(message.location().url)) failure.resolve(false);
  });
  const start = Date.now();
  // A globe that draws asks for its satellite pictures. Then 5 s and 20 frames more, to draw them and for what goes
  // wrong after the start. In software, on a busy machine, one frame can take seconds.
  const draws = async () => {
    await Promise.all([
      page.waitForRequest(satellite, { timeout: 0 }),
      page.goto(`${home}${path}`, { waitUntil: 'domcontentloaded', timeout: 0 }),
    ]);
    await Promise.all([page.waitForTimeout(5_000), page.evaluate(() => new Promise((done) => {
      let left = 20;
      requestAnimationFrame(function frame() { if (left--) requestAnimationFrame(frame); else done(); });
    }))]);
    return await page.locator(view).count() > 0 && !await page.locator('.atlas-boot').count();
  };
  const started = await Promise.race([draws().catch(() => false), failure.promise, wait(120_000, false, { ref: false })]);
  console.log(`${path} ${started ? 'starts' : 'DOES NOT START'} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
  if (!started) {
    process.exitCode = 1;
    await page.waitForTimeout(2_000); // The first error is not always the one that tells the most.
    const text = await page.innerText('body', { timeout: 5_000 }).catch(() => 'The page does not answer.');
    console.error(`  ${text.replace(/\s+/g, ' ').trim().slice(0, 200)}`);
    for (const error of errors) console.error(`  ${error.slice(0, 300)}`);
    console.error(`  It has to show ${view}, with satellite pictures and no error.`);
  }
  // Two globes at once are too much for a computer that draws in software.
  await page.close();
}
await browser.close();
await site.close();
