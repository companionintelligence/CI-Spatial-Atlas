/** The map: everything that needs Cesium. main.tsx imports it after loading Cesium (cesiumRuntime.ts). */
import { GoogleMaps, Ion } from 'cesium';
import { localOnly } from './localOnly.js';
import { AtlasApp } from './AtlasApp.js';
import { atlasChrome } from './embed/embedMode.js';
import { LeftOutFiles } from './interop/LeftOutFiles.js';
import './theme/clarity.css';

const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;

// Use the configured Cesium ion token for real World Imagery / World Terrain.
// Without one, clear Cesium's *bundled* default token (a short-lived shared JWT)
// so the viewer detects "no ion" and loads the offline basemap immediately,
// instead of stalling on an ion request that will 401 or hang.
Ion.defaultAccessToken = localOnly() ? '' : env.VITE_CESIUM_ION_TOKEN ?? '';

// Google Maps Platform key, used for Photorealistic 3D Tiles (the buildings
// layer) and Street View. Cesium reads it off this global rather than taking it
// per-call, so it has to be set before any viewer mounts.
if (!localOnly() && env.VITE_GOOGLE_MAPS_API_KEY) GoogleMaps.defaultApiKey = env.VITE_GOOGLE_MAPS_API_KEY;

export const MapApp = () => <><AtlasApp />{atlasChrome(window.location.search).interop && <LeftOutFiles />}</>;
