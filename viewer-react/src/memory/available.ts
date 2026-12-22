import { isDesktopShell } from '../native/bridge.js';

/**
 * Whether this build offers to connect a Companion Memory.
 *
 * The desktop app does not. A Memory answers a fixed list of app addresses, and the desktop app's
 * are not on it, so its sign-in could never finish. `VITE_ATLAS_CONNECT=off` leaves the feature out
 * of any other build, for a store that asks for one without an account.
 */
export function memoryConnectAvailable(
  env: Record<string, string | undefined> = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {},
): boolean {
  return !isDesktopShell() && env.VITE_ATLAS_CONNECT?.trim().toLowerCase() !== 'off';
}
