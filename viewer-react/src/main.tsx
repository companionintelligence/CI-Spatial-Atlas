import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { GoogleMaps, Ion } from 'cesium';
import './theme/theme.css';
import './theme/atlas.css';
import { AtlasApp } from './AtlasApp.js';
import './theme/clarity.css';
import { maybeInstallXREmulator } from './renderers/xr/devEmulator.js';
import { rendererForDevice } from './renderers/rendererForDevice.js';
import { restoreNativeMemoryConnection } from './memory/auth.js';
import { restoreHistoryGrant } from './auth/historyGrant.js';
import { registerServiceWorker } from './pwa/registerServiceWorker.js';

// Use the configured Cesium ion token for real World Imagery / World Terrain.
// Without one, clear Cesium's *bundled* default token (a short-lived shared JWT)
// so the viewer detects "no ion" and loads the offline basemap immediately,
// instead of stalling on an ion request that will 401 or hang.
const ionToken = (import.meta as unknown as { env: Record<string, string | undefined> }).env
  .VITE_CESIUM_ION_TOKEN;
Ion.defaultAccessToken = ionToken ?? '';

// Google Maps Platform key, used for Photorealistic 3D Tiles (the buildings
// layer) and Street View. Cesium reads it off this global rather than taking it
// per-call, so it has to be set before any viewer mounts.
const googleKey = (import.meta as unknown as { env: Record<string, string | undefined> }).env
  .VITE_GOOGLE_MAPS_API_KEY;
if (googleKey) GoogleMaps.defaultApiKey = googleKey;

// Installable as an app, with an offline page. Production builds only; see
// src/pwa/registerServiceWorker.ts and public/sw.js. It never throws (it runs before the
// viewer mounts, and the viewer works without the worker), so there is no try/catch here.
registerServiceWorker();

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
const reactRoot = createRoot(root);

// Choose the renderer before mounting. Resium/Cesium and the R3F/WebXR globe
// are separate app roots (ADR-0001) rather than two views of one shell, because
// nothing in the desktop chrome — rails, drawers, the scrubber — exists inside
// an immersive session. Importing the XR root only when it wins keeps 3D Tiles
// and WebXR out of the bundle every desktop visitor downloads.
// The emulator must be installed before rendererForDevice() runs — that is the
// function asking navigator.xr whether an immersive session is possible, so
// installing afterwards leaves it having already chosen the desktop globe.
void maybeInstallXREmulator()
  // Before the first render, so the viewer starts on a saved native connection
  // instead of the bundled demo.
  .then(() => Promise.all([restoreNativeMemoryConnection(), restoreHistoryGrant()]))
  .then(() => rendererForDevice())
  .then(async (choice) => {
    if (choice === 'cesium') {
      reactRoot.render(
        <StrictMode>
          <AtlasApp />
        </StrictMode>,
      );
      return;
    }
    // 'xr-ar' is the same XR root, entered in immersive-ar. See rendererChoice.ts.
    const { XRAtlasApp } = await import('./renderers/xr/XRAtlasApp.js');
    reactRoot.render(
      <StrictMode>
        <XRAtlasApp entry={choice === 'xr-ar' ? 'ar' : 'vr'} />
      </StrictMode>,
    );
  })
  .catch(() => {
    reactRoot.render(
      <div className="atlas-boot" role="alert"><div className="msg">
        <strong>Atlas couldn’t start.</strong>
        <span>Check your connection and try loading the globe again.</span>
        <button className="atlas-btn primary" onClick={() => location.reload()}>Reload Atlas</button>
      </div></div>,
    );
  });
