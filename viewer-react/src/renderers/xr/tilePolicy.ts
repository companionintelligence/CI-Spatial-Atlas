import type { MapPack } from '../../offline/maps.js';

export type PhotorealSource = 'google' | 'ion-google';
export type TileSource = 'esri' | PhotorealSource | MapPack;

export function isSavedSource(source: TileSource): source is MapPack {
  return typeof source === 'object';
}

export function isPhotorealSource(source: TileSource): source is PhotorealSource {
  return source === 'google' || source === 'ion-google';
}

export interface TilePolicy {
  source: TileSource;
  hybrid: boolean;
  near: PhotorealSource | null;
  backup: PhotorealSource | null;
}

/** Opening Atlas never starts a paid tileset unless the URL explicitly asks
 * for it. A flight or manual zoom can opt into more detail from orbit. */
export function tilePolicy(wanted: string | null, direct: boolean, ion: boolean, pack: MapPack | null = null): TilePolicy {
  // Snapshot the selected server pack for the lifetime of the XR session.
  // Even an explicit online URL or a missing local tile must stay offline.
  if (pack) return { source: pack, hybrid: false, near: null, backup: null };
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
  if (!isPhotorealSource(failed) || policy.source !== failed) return policy;
  const next = allowIon ? policy.backup : null;
  return { ...policy, source: next ?? 'esri', near: next, backup: null };
}

/** Hysteresis keeps the active provider stable around the zoom threshold. */
export function nextAutoTileSource(
  current: TileSource, renderedRadius: number, near: PhotorealSource = 'google',
): TileSource {
  if (isSavedSource(current)) return current;
  if (current === 'esri' && renderedRadius > 8) return near;
  if (current !== 'esri' && renderedRadius < 3) return 'esri';
  return current;
}
