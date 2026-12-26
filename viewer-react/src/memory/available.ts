import { onDeviceOnly } from '../localOnly.js';
import { isDesktopShell, isNativeShell } from '../native/bridge.js';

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
  return !onDeviceOnly() && !isDesktopShell() && env.VITE_ATLAS_CONNECT?.trim().toLowerCase() !== 'off';
}

const APPROVAL_PAGES = ['https://atlas.ci.computer', 'http://localhost:4174', 'http://127.0.0.1:4174'];

/**
 * Whether "Connect with Companion" can work on this page. Companion answers the phone apps and a
 * fixed list of pages. A copy of Atlas anywhere else, such as on a Hub, has only the address form.
 */
export function companionApprovalAvailable(): boolean {
  return !onDeviceOnly() && (isNativeShell() || APPROVAL_PAGES.includes(globalThis.location?.origin ?? ''));
}
