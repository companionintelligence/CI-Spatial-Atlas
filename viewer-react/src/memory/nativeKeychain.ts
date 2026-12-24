/**
 * The phone's secure storage: the Keychain on iOS, a key of the Keystore on Android. Outside
 * the native apps there is none, and nothing here reads or writes anything.
 *
 * The other half is AtlasKeychainPlugin, in viewer-react/mobile/ios/App/App and in
 * viewer-react/mobile/android/app/src/main/java/com/companionintelligence/atlas.
 */
import { nativePlugin } from '../native/bridge.js';

interface SecureStorage {
  get(options: { key: string }): Promise<{ value: string }>;
  set(options: { key: string; value: string }): Promise<{ value: boolean }>;
  remove(options: { key: string }): Promise<{ value: boolean }>;
}

/** The apps' own plugin. It took the name of the package it replaced, along with what that saved. */
const keychain = () => nativePlugin<SecureStorage>('SecureStoragePlugin');

/** The longest a launch waits for the Keychain before it opens the demo instead. */
const READ_TIMEOUT_MS = 3000;

/**
 * The stored value, or null when nothing is stored or the Keychain does not answer in time. Rejects
 * when there may be a value and the phone could not read it.
 */
export async function readSecret(key: string): Promise<string | null> {
  const store = keychain();
  if (!store) return null;

  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS);
  });
  const read = store.get({ key }).then(({ value }) => value || null, (error: unknown) => {
    // How both apps refuse a key that holds nothing.
    if (/does not exist/.test(String((error as { message?: unknown } | null)?.message))) return null;
    throw error;
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** Store a value. Returns false when the phone did not, which only reading it back can tell. */
export async function writeSecret(key: string, value: string): Promise<boolean> {
  const store = keychain();
  if (!store) return false;

  try {
    await store.set({ key, value });
    return (await store.get({ key })).value === value;
  } catch {
    return false;
  }
}

/** Remove a stored value, if there is one. Rejects when it is still there. */
export async function removeSecret(key: string): Promise<void> {
  await keychain()?.remove({ key });
}
