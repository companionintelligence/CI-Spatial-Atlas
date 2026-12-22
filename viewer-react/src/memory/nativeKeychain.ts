/**
 * The phone's secure storage: the Keychain on iOS, the Keystore on Android. Outside
 * the native apps there is none, and nothing here reads or writes anything.
 */
import { nativePlugin } from '../native/bridge.js';

interface SecureStorage {
  get(options: { key: string }): Promise<{ value: string }>;
  set(options: { key: string; value: string }): Promise<{ value: boolean }>;
  remove(options: { key: string }): Promise<{ value: boolean }>;
}

const keychain = () => nativePlugin<SecureStorage>('SecureStoragePlugin');

/** The stored value, or null when nothing is stored or the Keychain is unreachable. */
export async function readSecret(key: string): Promise<string | null> {
  const store = keychain();
  if (!store) return null;

  try {
    const { value } = await store.get({ key });
    return value || null;
  } catch {
    // The plugin rejects a key it has never stored, so a rejection is the normal empty case.
    return null;
  }
}

/** Store a value. Returns false when the Keychain refuses it. */
export async function writeSecret(key: string, value: string): Promise<boolean> {
  const store = keychain();
  if (!store) return false;

  try {
    return (await store.set({ key, value })).value;
  } catch {
    return false;
  }
}

/** Remove a stored value. A key that was never stored is not an error. */
export async function removeSecret(key: string): Promise<void> {
  try {
    await keychain()?.remove({ key });
  } catch {
    // Already absent, which is the state we wanted.
  }
}
