/** The session Atlas asks a headset for, on both of its pages. */
import { createXRStore } from '@react-three/xr';
import { Controller, Hand } from './Controllers.js';
import { initialTilePolicy } from './ImageryGlobe.js';
import { localInputs } from './localInputs.js';
import { isSavedSource } from './tilePolicy.js';

/** The controller models that scripts/build-plugins.ts puts on the site, so that none come from another one. */
const siteInputs = (page: string) => ({
  baseAssetPath: new URL('/xr/profiles/', page).href,
  defaultControllerProfileId: 'generic-trigger-squeeze-thumbstick',
  controller: Controller,
  hand: Hand,
});

/**
 * `offered` is the session that the browser's own enter button opens, and a link that was followed
 * from inside a headset. False leaves both to the page.
 */
export function createAtlasXRStore(offered: 'immersive-vr' | 'immersive-ar' | false) {
  const page = window.location.href;
  return createXRStore({
    ...(isSavedSource(initialTilePolicy().source) ? localInputs(page) : siteInputs(page)),
    // `maybeInstallXREmulator()` installs an emulated headset before any of this is loaded. The
    // library has one of its own, on by default when the host is `localhost`, as it is in every app
    // shell. It would be a second one, with an extra, misleading "Enter XR" control.
    emulate: false,
    offerSession: offered,
    enterGrantedSession: offered && [offered],
    // Asking for these makes a headset ask the person about their room, and Atlas uses none of them.
    anchors: false,
    meshDetection: false,
    planeDetection: false,
    hitTest: false,
    domOverlay: false,
    // Foveation trades edge sharpness for fill rate. The globe's detail is where
    // the viewer is looking, so this is nearly free.
    foveation: 0.4,
    // The library asks for the fastest rate there is: 120 on a Quest 3, with 8 ms to draw both eyes.
    frameRate: (rates) => (Array.from(rates).includes(72) ? 72 : false),
  });
}
