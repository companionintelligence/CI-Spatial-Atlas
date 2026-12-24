// Takes out of an app's copy of the viewer what only a browser uses, about 6 MB of it. The Capacitor
// CLI runs this after every `cap copy` and `cap sync` (capacitor:copy:after in package.json).
//
// The web views of iOS and Android have no WebXR, so /headset/ and the controller models have no use
// there. The phone apps register no service worker, which is what shows the offline pages, and nobody
// installs them from a web page, which is where the browser shows the screenshots.
import { rmSync } from 'node:fs';
import { join } from 'node:path';

const COPIES = { ios: 'ios/App/App/public', android: 'android/app/src/main/assets/public' };
const FOR_BROWSERS = ['headset', 'offline', 'screenshots', 'xr/profiles'];

const platform = process.env.CAPACITOR_PLATFORM_NAME;
// Without a platform in the command the CLI also runs this for "web", which has no copy.
if (platform !== 'web') {
  const copy = COPIES[platform];
  if (!copy) throw new Error('Run this through the Capacitor CLI, which says which app it copied to.');
  for (const folder of FOR_BROWSERS) {
    rmSync(join(import.meta.dirname, '..', copy, folder), { recursive: true, force: true });
  }
}
