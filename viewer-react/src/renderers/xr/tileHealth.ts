/** A short run of failed detail tiles means the current source is unusable. */
const FAILURE_WINDOW_MS = 10_000;
const FAILURE_LIMIT = 3;

export interface TileHealth {
  loaded: number;
  recentErrors: number;
  firstErrorAtMs: number;
  fallbackRequested: boolean;
}

export function createTileHealth(): TileHealth {
  return { loaded: 0, recentErrors: 0, firstErrorAtMs: 0, fallbackRequested: false };
}

/** Any successfully parsed model breaks a failure streak. */
export function recordTileModel(health: TileHealth): boolean {
  health.loaded++;
  health.recentErrors = 0;
  health.firstErrorAtMs = 0;
  return health.loaded === 1;
}

/** Returns true once when a failed root or a burst of failed detail tiles warrants fallback. */
export function recordTileError(health: TileHealth, rootFailed: boolean, nowMs: number): boolean {
  if (health.fallbackRequested) return false;
  if (rootFailed) {
    health.fallbackRequested = true;
    return true;
  }
  if (health.recentErrors === 0 || nowMs - health.firstErrorAtMs > FAILURE_WINDOW_MS) {
    health.recentErrors = 0;
    health.firstErrorAtMs = nowMs;
  }
  if (++health.recentErrors < FAILURE_LIMIT) return false;
  health.fallbackRequested = true;
  return true;
}
