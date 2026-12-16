/** Cesium's Google Photorealistic 3D Tiles asset. The ion route has its
 * own entitlement and attribution. Don't retry rate limits or network errors. */
export const GOOGLE_ION_ASSET_ID = 2275207;

export async function requestGoogleTiles<T>(
  direct: (() => Promise<T>) | undefined,
  ion: (() => Promise<T>) | undefined,
  current: () => boolean,
) {
  if (direct) {
    try {
      return { tiles: await direct(), source: 'direct' as const };
    } catch (error) {
      const status = (error as { statusCode?: number } | null)?.statusCode;
      if (!ion || !current() || !(status === 401 || status === 403 || status === 404)) throw error;
    }
  }
  if (!ion || !current()) throw new Error('No active 3D provider');
  return { tiles: await ion(), source: 'ion' as const };
}
