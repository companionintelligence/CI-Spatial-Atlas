/** Exercise actual hit targets on the sample journey in the built viewer.
 * Use the bundled globe, keeping the public imagery APIs and account services offline. */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { preview } from 'vite';

const output = resolve(process.argv[2] || 'map-controls');
await mkdir(output, { recursive: true });
const root = resolve(import.meta.dirname, '..');
const references = resolve(process.argv[3] || resolve(root, '../docs/screenshots/map-controls'));
const site = await preview({ root, logLevel: 'warn', preview: { host: '127.0.0.1', port: 0 } });
const origin = 'http://127.0.0.1:' + site.httpServer.address().port;
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'],
});
const errors = [];
try {
  for (const [width, height] of [[320, 720], [390, 844], [1440, 960]]) {
    const page = await browser.newPage({
      viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600,
      locale: 'en-US', timezoneId: 'UTC', reducedMotion: 'reduce', serviceWorkers: 'block',
    });
    // Slow GPUs may use the bundled Natural Earth tiles. offlineImagery switches
    // to them if Blue Marble takes more than 1.8 seconds to decode.
    const naturalEarth = Promise.withResolvers();
    page.on('response', response => {
      if (response.ok() && response.url().startsWith(origin + '/cesium/Assets/Textures/NaturalEarthII/')
        && response.headers()['content-type'] === 'image/jpeg') naturalEarth.resolve('Natural Earth');
    });
    page.on('pageerror', error => errors.push([width, error.message]));
    await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
    await page.goto(origin + '/?renderer=cesium');
    const button = name => page.getByRole('button', { name, exact: true });
    await button('Map layers').click();
    await page.getByText('Offline globe', { exact: true }).click();
    if (await button('Close map menu').isVisible()) await button('Close map menu').click();
    const imagery = await Promise.race([
      page.getByText(/Blue Marble · Reto/).first().waitFor({ state: 'attached', timeout: 120_000 }).then(() => 'Blue Marble'),
      naturalEarth.promise,
    ]);
    console.log(width, 'offline provider:', imagery);
    await page.locator('.cesium-widget-credits a:visible').first().waitFor();
    const marker = page.locator('.geo-print').first();
    await marker.waitFor({ timeout: 120_000 });
    await page.mouse.move(0, 0);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.querySelectorAll('.print-paper img')].map(img => img.decode()));
    });
    // Keyboard focus makes the actual target and the active photograph visible.
    await page.keyboard.press('Tab');
    await marker.focus();
    await page.waitForFunction(() => document.activeElement?.matches('.geo-print:focus-visible'));
    const image = await page.screenshot({ path: resolve(output, width + '.png'), animations: 'disabled' });
    const reference = await readFile(resolve(references, width + '-after.png'));
    // Compare the fixed toolbars. Cesium renders the globe itself differently
    // across GPUs, and text antialiasing can vary between Chrome versions.
    const mismatch = await page.evaluate(async ([before, after]) => {
      const crop = async data => {
        const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(data)], { type: 'image/png' }));
        if (image.width !== innerWidth || image.height !== innerHeight) throw new Error('Unexpected screenshot size');
        const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d');
        ctx.drawImage(image, 0, 0);
        return ctx;
      };
      const actual = await crop(after), expected = await crop(before);
      return ['.atlas-tools', '.atlas-globe-controls', '.atlas-projection'].map(selector => {
        const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
        // "Aerial" changes to "Rooftop" when real map credentials are configured.
        const start = selector === '.atlas-globe-controls'
          ? document.querySelector('.globe-control-north').getBoundingClientRect().left
          : x;
        // The bottom controls follow the credit block. The reference globe's
        // credits are two 24px rows on phones and one 26px row on desktop.
        const referenceCredits = innerWidth < 600 ? 48 : 26;
        const credits = parseFloat(getComputedStyle(document.querySelector('.atlas-app')).getPropertyValue('--atlas-credit-height')) || 26;
        const referenceY = selector === '.atlas-tools' ? y : y + credits - referenceCredits;
        const pixels = (ctx, top) => ctx.getImageData(start, top, x + width - start, height).data;
        const a = pixels(actual, y), b = pixels(expected, referenceY);
        let different = 0;
        for (let i = 0; i < a.length; i += 4) {
          if (Math.abs(a[i] - b[i]) + Math.abs(a[i+1] - b[i+1]) + Math.abs(a[i+2] - b[i+2]) > 160) different++;
        }
        return [selector, different / (a.length / 4)];
      });
    }, [reference.toString('base64'), image.toString('base64')]);
    for (const [selector, ratio] of mismatch) {
      console.log(width, selector, (100 * ratio).toFixed(2) + '% changed');
      if (ratio > 0.04) errors.push([width, selector, 'toolbar changed', ratio]);
    }

    const failures = await page.evaluate(() => {
      const failures = [];
      const mast = '.atlas-mast > button, .atlas-tools > button, .atlas-layers > .atlas-icon-btn, .atlas-tools summary, .atlas-account button';
      const controls = '.geo-print, .atlas-globe-controls button, .atlas-projection button, .route-intro button';
      for (const element of document.querySelectorAll(mast + ', ' + controls)) {
        const r = element.getBoundingClientRect();
        if (!r.width || getComputedStyle(element).visibility === 'hidden') continue;
        const label = element.getAttribute('aria-label') || element.textContent.trim();
        if (r.width < 44 || r.height < 44) failures.push([label, r.width, r.height]);
        if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) failures.push([label, 'clipped']);
        if (element.disabled) continue;
        const hits = (x, y) => element.contains(document.elementFromPoint(x, y));
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        if (!hits(x, y)) failures.push([label, 'covered']);
        if (element.matches('.geo-print')) {
          const photo = element.querySelector('.print-paper').getBoundingClientRect();
          if (!label || !hits(x - 19, y) || !hits(x + 19, y) || !hits(x, y + 19) || !hits(x, y - 19) ||
            !hits(photo.left + photo.width / 2, photo.top + photo.height / 2)) failures.push([label, 'unreachable']);
        }
      }
      if (document.documentElement.scrollWidth > innerWidth) failures.push(['horizontal overflow']);
      if (!document.querySelector('.geo-print:focus-visible')) failures.push(['lost keyboard focus']);
      return failures;
    });
    errors.push(...failures.map(failure => [width, ...failure]));
    // Press outside the old 20-pixel marker or use the native keyboard action.
    if (width < 600) await marker.tap({ position: { x: 40, y: 22 } });
    else await page.keyboard.press('Enter');
    await page.locator('.atlas-inspector.memory-detail').waitFor();
    await page.close();
  }
} finally {
  await browser.close();
  await site.close();
}
assert.deepEqual(errors, [], 'All controls must be reachable at every viewport');
