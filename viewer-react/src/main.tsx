import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './theme/theme.css';
import './theme/atlas.css';
import { StartupError } from './StartupError.js';
import { restoreHistoryGrant } from './auth/historyGrant.js';
import { loadCesium } from './cesiumRuntime.js';
import { restoreNativeMemoryConnection } from './memory/auth.js';
import { keepData, restoreKeptData } from './native/keptData.js';
import { hideSplash } from './native/splash.js';
import { registerServiceWorker } from './pwa/registerServiceWorker.js';
import { rendererForDevice } from './renderers/rendererForDevice.js';
import { maybeInstallXREmulator } from './renderers/xr/devEmulator.js';
import { AppErrorBoundary } from './ui/AppStopped.js';

// Installable as an app, with an offline page. Production builds only; see
// src/pwa/registerServiceWorker.ts and public/sw.js. It never throws (it runs before the
// viewer mounts, and the viewer works without the worker), so there is no try/catch here.
registerServiceWorker();
// index.html has its own loading screen, so the phone apps' launch picture can go.
hideSplash();

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
const reactRoot = createRoot(root);

/**
 * The view for this visit. Resium/Cesium and the R3F/WebXR globe are separate app roots
 * (ADR-0001) rather than two views of one shell, because nothing in the desktop chrome (rails,
 * drawers, the scrubber) exists inside an immersive session. Only the one that opens is
 * downloaded: a headset never loads Cesium, and a desktop never loads 3D Tiles and WebXR.
 */
async function openView(): Promise<ReactNode> {
  // Before rendererForDevice(), which asks navigator.xr whether an immersive session is possible.
  await maybeInstallXREmulator();
  const choice = await rendererForDevice();
  if (choice === 'cesium') {
    await loadCesium();
    const { AtlasApp } = await import('./mapApp.js');
    return <AtlasApp />;
  }
  // 'xr-ar' is the same XR root, entered in immersive-ar. See rendererChoice.ts.
  const { XRAtlasApp } = await import('./renderers/xr/XRAtlasApp.js');
  return <XRAtlasApp entry={choice === 'xr-ar' ? 'ar' : 'vr'} />;
}

/** The longest the first render waits for a phone app to put back what people made. */
const RESTORE_LIMIT_MS = 3000;

async function restoreWork(): Promise<void> {
  // Keeping starts only when everything is back, so an emptied store is never copied over the
  // good copy.
  const restored = restoreKeptData().then(keepData, (error: unknown) => {
    console.warn('[atlas] could not put back what was kept on this device', error);
  });
  await Promise.race([restored, new Promise((resolve) => setTimeout(resolve, RESTORE_LIMIT_MS))]);
}

// Ready before the first render too, so the viewer starts on a saved native connection instead of
// the bundled demo. The connection comes first: drawings kept for a Memory go back only while this
// device is connected to it.
const restored = Promise.all([restoreNativeMemoryConnection(), restoreHistoryGrant()]).then(restoreWork);

Promise.all([openView(), restored])
  .then(([view]) => {
    reactRoot.render(
      <StrictMode>
        <AppErrorBoundary>{view}</AppErrorBoundary>
      </StrictMode>,
    );
  })
  .catch((error: unknown) => {
    console.error('[atlas] could not start', error);
    reactRoot.render(<StartupError />);
  });
