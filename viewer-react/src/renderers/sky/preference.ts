const PREFERENCE = 'atlas.sky.v1';

/** Whether this device draws the realistic sky. Somebody who turned it off, on a slow or a
 * warm phone, does not have to do so again at every start. */
export function skyWanted(): boolean {
  try { return localStorage.getItem(PREFERENCE) !== 'off'; } catch { return true; }
}

export function rememberSky(on: boolean): void {
  try { localStorage.setItem(PREFERENCE, on ? 'on' : 'off'); } catch { /* For this visit only */ }
}
