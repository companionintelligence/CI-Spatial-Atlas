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

/** A Quest 3 can draw 120 frames a second, with 8 ms for both eyes. */
const FRAME_RATE = 72;

/**
 * `offered` is the session that the browser's own enter button opens, and a link that was followed
 * from inside a headset. False leaves both to the page.
 */
export function createAtlasXRStore(offered: 'immersive-vr' | 'immersive-ar' | false) {
  const page = window.location.href;
  const store = createXRStore({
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
    // The library would ask as a part of opening the session. A browser that never answers would leave a page
    // waiting, and one that refuses when the session ends would let it say that VR did not start.
    frameRate: false,
  });
  store.subscribe(({ session }, before) => {
    if (session === before.session || !session?.supportedFrameRates?.includes(FRAME_RATE)) return;
    session.updateTargetFrameRate(FRAME_RATE).catch(() => { /* It draws at the rate that it has. */ });
  });
  return store;
}
