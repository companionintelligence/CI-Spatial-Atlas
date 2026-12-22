/**
 * The single-key shortcuts for the map, such as R and Space. They can be switched off, because
 * speech input and a hand resting on the keyboard set them off by accident.
 */
const KEY = 'atlas.shortcuts.v1';

export function shortcutsEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; }
}

export function rememberShortcuts(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* Lasts until Atlas closes. */ }
}

/** The keys for a command, as this computer names them. */
export const commandKeys = (key: string, platform = globalThis.navigator?.platform ?? ''): string =>
  (/mac|iphone|ipad/i.test(platform) ? '⌘' : 'Ctrl+') + key;
