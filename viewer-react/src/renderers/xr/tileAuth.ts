import { CesiumIonAuthPlugin, GoogleCloudAuthPlugin } from '3d-tiles-renderer/core/plugins';
import type { TilesRenderer } from '3d-tiles-renderer/three';
import type { PhotorealSource } from './tilePolicy.js';
import { GOOGLE_ION_ASSET_ID } from '../googleTiles.js';

/** Cesium ion's external Google Photorealistic 3D Tiles asset. Its own
 * plugin resolves the asset and registers Google's session and credit plugin. */
export function registerPhotorealAuth(tiles: TilesRenderer, provider: PhotorealSource, apiToken: string) {
  tiles.fetchOptions = { ...tiles.fetchOptions, credentials: 'omit', referrerPolicy: 'strict-origin' };
  const options = { apiToken, autoRefreshToken: false, useRecommendedSettings: false };
  tiles.registerPlugin(provider === 'ion-google'
    ? new CesiumIonAuthPlugin({ ...options, assetId: String(GOOGLE_ION_ASSET_ID) })
    : new GoogleCloudAuthPlugin(options));

  // Ion's external root contains a key. Keep it out of the URL published in
  // renderer events. The auth plugin adds it to the actual Google request.
  tiles.registerPlugin({
    name: 'ATLAS_TILE_URL',
    priority: -1,
    // On the first GET the native fetch path parses even error pages as a
    // tileset, losing the HTTP status. The plugin's one-shot session opener
    // checks status and returns that same root, without a second request.
    fetchData(value: string, options: RequestInit) {
      if (new URL(value).pathname !== '/v1/3dtiles/root.json') return null;
      const google = tiles.getPluginByName('GOOGLE_CLOUD_AUTH_PLUGIN') as {
        auth?: { refreshToken(options: RequestInit): Promise<unknown> };
      } | null;
      return google?.auth?.refreshToken?.(options) ?? null;
    },
    preprocessURL(value: string) {
      if (!value.includes('key=')) return value;
      const url = new URL(value);
      if (url.hostname !== 'tile.googleapis.com') return value;
      url.searchParams.delete('key');
      return url.href;
    },
  });
}

export function tileAccessFailure(error: unknown) {
  const status = error instanceof Error ? /(?:error code|status)\s*(401|403|404|429)\b/i.exec(error.message)?.[1] : null;
  return status === '429' ? 'quota' : status ? 'denied' : null;
}
