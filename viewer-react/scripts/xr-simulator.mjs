/** Run against a local dev server with `node scripts/xr-simulator.mjs 4297 [output] [--record] [--world | --headset] [--headless]`.
 * IWER's Quest 3 controller profile drives the actual WebXR input sources.
 * This never connects to a headset or opens a signed-in browser profile.
 * ATLAS_BROWSER_CHANNEL=msedge uses Edge instead of Chrome.
 */
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { Quaternion, Vector3 } from 'three';

const port = Number(process.argv[2] ?? 5173);
assert(Number.isInteger(port) && port >= 1 && port <= 65535);
const output = resolve(process.argv[3] ?? 'test-results/xr-simulator');
const headset = process.argv.includes('--headset');
const vacation = headset || process.argv.includes('--world');
const sample = vacation ? 'world-postcards' : 'sample-pacific-journey';
const story = JSON.parse(await readFile(new URL('../public/stories/' + sample + '.json', import.meta.url), 'utf8'));
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
  channel: process.env.ATLAS_BROWSER_CHANNEL || 'chrome', headless: process.argv.includes('--headless'),
  args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
});
const record = process.argv.includes('--record');
const viewport = { width: record ? 1600 : 1450, height: 900 };
const page = await browser.newPage({ viewport, recordVideo: record ? { dir: output, size: viewport } : undefined });
const start = Date.now();
// Monitor the page's actual Web Audio destination. In recording mode only,
// duplicate this demo's synthesized output to an Opus stream. No microphone,
// system audio, volume adjustment or synthesized replacement soundtrack.
await page.addInitScript(({ record, start }) => {
  if (location.hostname !== '127.0.0.1' || window.top !== window) return;
  const connect = AudioNode.prototype.connect;
  const outputTimes = [];
  let stream, recorder;
  const chunks = [];
  AudioNode.prototype.connect = function (destination, ...args) {
    const result = connect.call(this, destination, ...args);
    if (destination === this.context.destination && this.context instanceof AudioContext) {
      outputTimes.push((Date.now() - start) / 1000);
      if (record) {
        if (!stream) {
          stream = this.context.createMediaStreamDestination();
          recorder = new MediaRecorder(stream.stream, { mimeType: 'audio/webm;codecs=opus' });
          recorder.ondataavailable = event => chunks.push(event.data);
          recorder.start();
        }
        connect.call(this, stream);
      }
    }
    return result;
  };
  window.finishDemoAudio = async () => {
    if (!recorder) return { outputTimes };
    const stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.stop();
    await stopped;
    const reader = new FileReader();
    const ready = new Promise(resolve => { reader.onload = () => resolve(reader.result.split(',')[1]); });
    reader.readAsDataURL(new Blob(chunks));
    return { outputTimes, data: await ready };
  };
}, { record, start });
const errors = [];
page.on('pageerror', e => errors.push(e.name));
page.on('console', message => {
  if (message.type() === 'error' && /shader|webgl|three\.js/i.test(message.text())) {
    const note = message.text().replace(/https?:\S+/g, '[resource]').slice(0, 520);
    console.error(note);
    errors.push('WebGL error');
  }
});
const results = {};
const until = fn => page.waitForFunction(fn, null, { polling: 100, timeout: 45000 });
const photo = () => until(() => window.__atlasXR.three.scene.getObjectByName('memory-photo')?.visible);
const frame = (count = 4) => page.evaluate(async n => {
  const session = window.__atlasXR.three.gl.xr.getSession();
  while (n--) await new Promise(resolve => session.requestAnimationFrame(() => resolve()));
}, count);
const tap = async (hand, key) => {
  for (const value of [1, 0]) {
    await page.evaluate(([hand, key, value]) =>
      window.__atlasXRDevice.controllers[hand].updateButtonValue(key, value), [hand, key, value]);
    await frame();
  }
};
/** Point the right controller at a place in the room. */
const aimRight = async target => {
  const from = new Vector3(0.22, 1.38, -0.3);
  const orientation = new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), target.clone().sub(from).normalize());
  await page.evaluate(([position, quaternion]) => {
    const controller = window.__atlasXRDevice.controllers.right;
    controller.position.set(...position);
    controller.quaternion.set(...quaternion);
  }, [from.toArray(), orientation.toArray()]);
  await frame(8);
};
const capture = async name => {
  const snapshot = await page.evaluate(() => {
    const { three, world, time } = window.__atlasXR;
    return {
      presenting: three.gl.xr.isPresenting, eyes: three.gl.xr.getCamera().cameras.length,
      radius: world.transform.scale * 6378137, epoch: time(), recenter: world.recenterEpoch,
      photo: !!three.scene.getObjectByName('memory-photo')?.visible,
      tiles: window.__atlasTiles?.stats(), menu: window.__atlasWristMenu?.glance(),
    };
  });
  snapshot.seconds = (Date.now() - start) / 1000;
  console.log(name, JSON.stringify(snapshot));
  results[name] = snapshot;
  await page.screenshot({ path: resolve(output, name + '.jpg'), quality: 94 });
  if (record) await page.waitForTimeout(name === 'reset' || name === 'zoom' ? 500 : 1750);
  return snapshot;
};
/** The installed headset app opens the dedicated page. Its first request
 * can be granted automatically or a browser may require a manual press. */
async function exerciseHeadset() {
  await page.goto('http://127.0.0.1:' + port + '/headset/?xremu=quest3&tiles=satellite', { waitUntil: 'domcontentloaded' });
  await until(() => window.__atlasXR?.three.gl.xr.isPresenting);
  await page.evaluate(() => { window.__atlasXRDevice.stereoEnabled = true; });
  await frame(10);
  await photo();
  const opened = await capture('headset-opened');
  assert.equal(opened.epoch, Date.parse(story.scenes[0].time));
  assert.equal(opened.eyes, 2);
  await tap('right', 'b-button');
  await until(() => !window.__atlasXR.world.flight && window.__atlasXR.world.transform.scale * 6378137 > 795);
  await until(() => window.__atlasTiles?.stats().maxDepth >= 11 && window.__atlasTiles.stats().detail === 'ready');
  const city = await capture('headset-city');
  assert.equal(city.epoch, Date.parse(story.scenes[1].time));
  await page.evaluate(() => window.__atlasXR.three.gl.xr.getSession().end());
  await until(() => !window.__atlasXR.three.gl.xr.isPresenting);
  await page.evaluate(() => {
    const xr = navigator.xr;
    const request = xr.requestSession.bind(xr);
    window.pendingCalls = 0;
    xr.requestSession = () => new Promise((_, reject) => {
      window.pendingCalls++;
      window.denyEntry = () => reject(new DOMException('Declined', 'NotAllowedError'));
    });
    window.restoreEntry = () => { xr.requestSession = request; };
  });
  const enter = page.getByRole('button', { name: 'Enter VR', exact: true });
  await enter.click();
  const waiting = page.locator('#enter-vr[aria-busy="true"]');
  await waiting.waitFor();
  assert(await waiting.isDisabled());
  await waiting.evaluate(button => { button.click(); button.click(); });
  await page.evaluate(() => window.denyEntry());
  await page.getByRole('alert').waitFor();
  assert.equal(await page.evaluate(() => window.pendingCalls), 1);
  await page.evaluate(() => window.restoreEntry());
  await enter.click();
  await until(() => window.__atlasXR.three.gl.xr.isPresenting);
  await frame(10);
  await until(() => window.__atlasTiles?.stats().maxDepth >= 11 && window.__atlasTiles.stats().detail === 'ready');
  const resumed = await capture('headset-resumed');
  assert(resumed.radius > 795, 'The app title page must not discard a close-up');
  assert.equal(resumed.epoch, city.epoch);
  assert.equal(resumed.eyes, 2);
  await page.evaluate(() => window.__atlasXR.three.gl.xr.getSession().end());
  await until(() => !window.__atlasXR.three.gl.xr.isPresenting);
}

async function exerciseVacation() {
  if (!record) {
    // Dispatch as soon as Play is enabled. A normal Playwright click waits
    // for a stable layout and can miss a race with the first R3F commit.
    await page.addInitScript(() => {
      if (location.hash !== '#first-play') return;
      const observer = new MutationObserver(() => {
        const button = document.querySelector('.xr-journey button:enabled');
        if (!button) return;
        observer.disconnect();
        button.click();
      });
      observer.observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] });
    });
    await page.goto('http://127.0.0.1:' + port + '/?renderer=xr&xremu=quest3&tiles=satellite#first-play', { waitUntil: 'domcontentloaded' });
    await until(() => window.__atlasXR?.playing() && Number(document.querySelector('.xr-journey input')?.value) > 0);
    await page.getByRole('button', { name: 'Pause journey' }).click();
    await until(() => !window.__atlasXR.playing());
    console.log('XR first Play advanced the journey');
    // A hash-only change would retain the running scene.
    await page.goto('about:blank');
  }
  // No explicit story URL. A clean browser should start on the first postcard.
  await page.goto('http://127.0.0.1:' + port + '/?renderer=xr&xremu=quest3&tiles=satellite', {waitUntil: 'domcontentloaded'});
  await until(() => !!window.__atlasXRDevice && !!window.__atlasXR);
  assert.equal(story.scenes.length, 300);
  assert.deepEqual(await page.evaluate(() => window.__atlasXR.memories.map(m => m.id)), story.scenes.map(s => s.id));
  await photo();
  const opening = await capture('opening');
  assert.equal(opening.epoch, Date.parse(story.scenes[0].time));
  const enter = page.getByRole('button', {name:'Enter VR', exact: true});
  if (!record) {
    // A headset permission prompt can outlive a second tap. Hold one
    // simulated request open, decline it, and retry through IWER normally.
    await page.evaluate(() => {
      const xr = navigator.xr;
      const request = xr.requestSession.bind(xr);
      window.pendingCalls = 0;
      xr.requestSession = () => new Promise((_, reject) => {
        window.pendingCalls++;
        window.denyEntry = () => {
          xr.requestSession = request;
          reject(new DOMException('Declined', 'NotAllowedError'));
        };
      });
    });
    await enter.click();
    await until(() => window.pendingCalls === 1);
    const pending = page.locator('.xr-enter[aria-busy="true"]');
    assert(await pending.isDisabled());
    await pending.evaluate(button => button.click());
    assert.equal(await page.evaluate(() => window.pendingCalls), 1);
    await page.evaluate(() => window.denyEntry());
    await page.getByRole('alert').waitFor();
    assert(await enter.isEnabled());
  }
  await enter.click();
  await until(() => window.__atlasXR.three.gl.xr.isPresenting);
  await page.evaluate(() => { window.__atlasXRDevice.stereoEnabled = true; });
  await frame(8);
  const stereo = await capture('stereo');
  assert.equal(stereo.eyes, 2);
  assert(stereo.photo);
  await tap('left', 'thumbstick');
  await until(() => window.__atlasXR.playing());
  await frame(8);
  await tap('left', 'thumbstick');
  await until(() => !window.__atlasXR.playing());
  const paused = await capture('paused');
  assert(paused.epoch > opening.epoch);
  await tap('right', 'b-button');
  const next = await capture('next');
  assert(next.epoch > paused.epoch);
  await tap('right', 'a-button');
  const anchored = await capture('recentered');
  assert(anchored.recenter > next.recenter && anchored.radius < 1);
  assert.equal(anchored.epoch, next.epoch, 'A must not rewind the scrapbook');
  await tap('left', 'y-button');
  const previous = await capture('previous');
  assert(previous.epoch < next.epoch);
  await until(() => !window.__atlasXR.world.flight && window.__atlasXR.world.transform.scale * 6378137 > 795);
  await page.evaluate(() => window.__atlasXR.three.gl.xr.getSession().end());
  await until(() => !window.__atlasXR.three.gl.xr.isPresenting);
  if (!record) {
    await until(() => window.__atlasTiles.stats().cameras === 1);
    await enter.click();
    await until(() => window.__atlasXR.three.gl.xr.isPresenting);
    await frame(10);
    const resumed = await capture('city-resumed');
    assert.equal(resumed.epoch, previous.epoch);
    assert(resumed.radius > 795, 'Re-entering VR should preserve the selected city');
    assert.equal(resumed.eyes, 2);
    await page.evaluate(() => window.__atlasXR.three.gl.xr.getSession().end());
    await until(() => !window.__atlasXR.three.gl.xr.isPresenting);
  }
  const sound = await page.evaluate(() => window.finishDemoAudio());
  results.sound = { outputTimes: sound.outputTimes };
  if (record && sound.data) await writeFile(resolve(output, 'effects.webm'), Buffer.from(sound.data, 'base64'));
}

async function exerciseThreeCoasts() {
  // This camera regression needs a bare globe followed by three distant
  // photo arrivals. The default vacation now opens at the first postcard.
  await page.goto('http://127.0.0.1:' + port + '/?renderer=xr&xremu=quest3&tiles=satellite&story=/stories/sample-pacific-journey.json', {waitUntil: 'domcontentloaded'});
  await until(() => !!window.__atlasXRDevice && !!window.__atlasXR && !!window.__atlasTiles);
  assert.deepEqual(await page.evaluate(() => window.__atlasXR.memories.map(m => m.title)), story.scenes.map(s => s.title));
  await until(() => window.__atlasTiles?.stats().detail === 'ready');
  await capture('preview');
  await page.getByRole('button', {name:'Enter VR'}).click();
  await until(() => window.__atlasXR.three.gl.xr.isPresenting);
  await frame(25);
  const overview = await capture('overview');
  assert(overview.presenting && overview.radius < 1 && !overview.photo);
  await tap('right', 'b-button');
  await until(() => window.__atlasXR.world.transform.scale * 6378137 > 795);
  await until(() => window.__atlasTiles?.stats().maxDepth >= 11 && window.__atlasTiles.stats().detail === 'ready');
  await photo();
  const city = await capture('arrival');
  assert(city.tiles.maxDepth > overview.tiles.maxDepth);
  await page.evaluate(() => window.__atlasXRDevice.controllers.right.updateAxes('thumbstick', 0, -0.8));
  await frame(14);
  await page.evaluate(() => window.__atlasXRDevice.controllers.right.updateAxes('thumbstick', 0, 0));
  const zoom = await capture('zoom');
  assert(zoom.radius > city.radius);
  await tap('right', 'a-button');
  const reset = await capture('reset');
  assert(reset.radius < 1 && reset.recenter > overview.recenter);
  assert.equal(reset.epoch, city.epoch);
  await page.evaluate(() => { window.__atlasXRDevice.stereoEnabled = true; });
  await frame(12);
  const stereo = await capture('stereo');
  assert.equal(stereo.eyes, 2);
  assert.equal(stereo.tiles.cameras, 2);
  if (record) await page.evaluate(() => { window.__atlasXRDevice.stereoEnabled = false; });
  // The XR library sends a click for a press this short, on top of the release
  // that Atlas reads itself. A switch must still move once.
  await tap('right', 'thumbstick');
  await until(() => !!window.__atlasXR.three.scene.getObjectByName('atlas-comfort'));
  const tunnel = () => page.evaluate(() => window.__atlasXR.world.comfort.tunnel);
  const before = await tunnel();
  await aimRight(new Vector3().fromArray(await page.evaluate(() => {
    const card = window.__atlasXR.three.scene.getObjectByName('atlas-comfort');
    const { top, bottom } = card.userData.rows[0];
    const y = card.geometry.parameters.height * (0.5 - (top + bottom) / 2);
    return card.localToWorld(card.position.clone().set(0, y, 0)).toArray();
  })));
  const trigger = value => page.evaluate(value => window.__atlasXRDevice.controllers.right.updateButtonValue('trigger', value), value);
  await trigger(1);
  await page.waitForTimeout(120);
  await trigger(0);
  await frame(12);
  await capture('comfort');
  assert.equal(await tunnel(), !before, 'A short press must change a comfort setting once');
  await tap('right', 'thumbstick');
  await until(() => !window.__atlasXR.three.scene.getObjectByName('atlas-comfort'));
  // Raise the left wrist, aim the other controller at a memory, then
  // press and release its trigger. No direct calls to Atlas actions.
  await page.evaluate(() => window.__atlasXRDevice.controllers.left.position.set(-0.11, 1.5, -0.6));
  await until(() => window.__atlasWristMenu.glance().opacity > 0.96);
  const { index, pose } = await page.evaluate(() => {
    const menu = window.__atlasWristMenu;
    // The default wrist list is newest first.
    return { index: menu.rows.findIndex(row => row.startsWith('select:')), pose: menu.pose() };
  });
  assert(index >= 0);
  const row = pose.rows[index];
  await aimRight(new Vector3(0, pose.height * (0.5 - (row.top + row.bottom) / 2), 0)
    .applyQuaternion(new Quaternion().fromArray(pose.quaternion)).add(new Vector3().fromArray(pose.position)));
  await capture('wrist');
  assert.equal(await page.evaluate(() => window.__atlasWristMenu.hovered()), index);
  await tap('right', 'trigger');
  await page.evaluate(() => window.__atlasXRDevice.controllers.left.position.set(-0.30, 1.32, -0.37));
  await until(() => window.__atlasXR.world.transform.scale * 6378137 > 795);
  await until(() => window.__atlasTiles?.stats().maxDepth >= 11 && window.__atlasTiles.stats().detail === 'ready');
  await photo();
  const last = await capture('wrist-arrival');
  assert.notEqual(last.epoch, city.epoch);
  await tap('left', 'y-button');
  await until(() => window.__atlasXR.world.transform.scale * 6378137 < 2);
  await until(() => window.__atlasXR.world.transform.scale * 6378137 > 795);
  await until(() => window.__atlasTiles?.stats().maxDepth >= 11 && window.__atlasTiles.stats().detail === 'ready');
  await photo();
  const previous = await capture('previous');
  assert(previous.epoch < last.epoch);
  // Look above the memory toward the actual horizon. The world and its
  // anchor must stay put while the headset turns.
  const tilt = (from, to) => page.evaluate(async ([from, to]) => {
    const session = window.__atlasXR.three.gl.xr.getSession();
    for (let i = 1; i <= 52; i++) {
      const fraction = i / 52;
      const angle = from + (to - from) * fraction * fraction * (3 - 2 * fraction);
      window.__atlasXRDevice.quaternion.set(Math.sin(angle / 2), 0, 0, Math.cos(angle / 2));
      await new Promise(resolve => session.requestAnimationFrame(() => resolve()));
    }
  }, [from, to]);
  await tilt(0, 1.08);
  const horizon = await capture('horizon');
  assert.equal(horizon.epoch, previous.epoch);
  assert(Math.abs(horizon.radius - previous.radius) < 0.01);
  await tilt(1.08, 0);
  await photo();
  await tap('left', 'x-button');
  await until(() => window.__atlasXR.world.transform.scale * 6378137 < 1);
  assert.equal(await page.evaluate(() => window.__atlasXR.time()), previous.epoch, 'X must preserve the selected visit');
  await page.evaluate(() => window.__atlasXR.three.gl.xr.getSession().end());
  await until(() => !window.__atlasXR.three.gl.xr.isPresenting);
  await page.setViewportSize({ width: 390, height: 844 });
  // Let the flat camera finish its own imagery requests before navigating.
  // Chrome aborts in-flight fetches on navigation, which looks like an
  // imagery failure in the console even on a healthy network.
  await until(() => window.__atlasTiles?.stats().cameras === 1 && window.__atlasTiles.stats().detail === 'ready');
  await page.waitForLoadState('networkidle');
  const sound = await page.evaluate(() => window.finishDemoAudio());
  results.sound = { outputTimes: sound.outputTimes };
  assert(sound.outputTimes.length >= 10, 'Expected Web Audio output across the journey');
  if (record) await writeFile(resolve(output, 'effects.webm'), Buffer.from(sound.data, 'base64'));
  await page.goto(page.url() + '&t=' + last.epoch, { waitUntil: 'domcontentloaded' });
  await until(() => window.__atlasTiles?.stats().detail === 'ready');
  await photo();
  const restored = await capture('restored');
  assert.equal(restored.epoch, last.epoch);
  assert(restored.radius < 1);
  assert(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth));
}

try {
  if (headset) await exerciseHeadset();
  else if (vacation) await exerciseVacation();
  else await exerciseThreeCoasts();
  assert.deepEqual(errors, []);
  console.log('Simulator session ended cleanly');
} catch (error) {
  await capture('failure').catch(() => {});
  console.error('Browser exceptions', errors);
  throw error;
} finally {
  await writeFile(resolve(output, 'evidence.json'), JSON.stringify({results, errors}, null, 2));
  await page.context().close();
  if (record) await page.video().saveAs(resolve(output, 'session.webm'));
  await browser.close();
}
