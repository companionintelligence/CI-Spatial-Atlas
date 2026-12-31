import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../theme/theme.css';
import './headset.css';
import { reloadForNewCredentials } from '../../embed/embedMode.js';
import { registerServiceWorker } from '../../pwa/registerServiceWorker.js';
import { AppErrorBoundary } from '../../ui/AppStopped.js';
import { maybeInstallXREmulator } from './devEmulator.js';
import { HeadsetApp } from './HeadsetApp.js';

// The same worker as the map's, for the page of the headset that has no connection.
registerServiceWorker();
reloadForNewCredentials();

const root = document.getElementById('root');
if (!root) throw new Error('#root not found');
const reactRoot = createRoot(root);

void maybeInstallXREmulator().then(() => {
  reactRoot.render(
    <StrictMode>
      <AppErrorBoundary><HeadsetApp /></AppErrorBoundary>
    </StrictMode>,
  );
});
