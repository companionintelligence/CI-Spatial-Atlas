export type PhotorealSource = 'google' | 'ion-google';
export type TileSource = 'esri' | PhotorealSource;

export interface TilePolicy {
  source: TileSource;
  hybrid: boolean;
  near: PhotorealSource | null;
  backup: PhotorealSource | null;
}

/** Opening Atlas never starts a paid tileset unless the URL explicitly asks
 * for it. A flight or manual zoom can opt into more detail from orbit. */
export function tilePolicy(wanted: string | null, direct: boolean, ion: boolean): TilePolicy {
  const hybrid = wanted !== 'google' && wanted !== 'ion-google' && wanted !== 'esri';
  const near = wanted === 'esri' ? null
    : direct && wanted !== 'ion-google' ? 'google' : ion ? 'ion-google' : null;
  return {
    source: hybrid ? 'esri' : near ?? 'esri',
    hybrid,
    near,
    backup: near === 'google' && ion ? 'ion-google' : null,
  };
}

/** Remember failures across recentering. Never restart the same failing
 * provider every frame or let a stale request replace a newer source. */
export function failedTileSource(policy: TilePolicy, failed: TileSource, allowIon = false): TilePolicy {
  if (failed === 'esri' || policy.source !== failed) return policy;
  const next = allowIon ? policy.backup : null;
  return { ...policy, source: next ?? 'esri', near: next, backup: null };
}

/** Hysteresis keeps the active provider stable around the zoom threshold. */
export function nextAutoTileSource(
  current: TileSource, renderedRadius: number, near: PhotorealSource = 'google',
): TileSource {
  if (current === 'esri' && renderedRadius > 8) return near;
  if (current !== 'esri' && renderedRadius < 3) return 'esri';
  return current;
}
