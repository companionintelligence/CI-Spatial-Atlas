import { forgetKeptData } from '../native/keptData.js';
import { disconnectMemory, openWithoutMemory, type StillListed } from './disconnectMemory.js';

/** Atlas's own names. On a Hub, other apps can share this address and keep things beside them. */
const OWN_KEY = /^(atlas\.|companion-atlas)/;
const OWN_DATABASES = ['companion-atlas-my-map', 'companion-atlas-local-handoff'];

function stores(): Storage[] {
  try { return [localStorage, sessionStorage]; }
  catch { return []; } // Blocked, so nothing is kept there.
}

function deleteOwnKeys(): void {
  for (const store of stores()) {
    const keys = Array.from({ length: store.length }, (_, i) => store.key(i)!);
    for (const key of keys) if (OWN_KEY.test(key)) store.removeItem(key);
  }
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { resolve(); return; }
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Atlas is open in another window. Close it there, then try again.'));
  });
}

/**
 * Delete everything Atlas keeps on this device, and end its sign-ins. Nothing in a Companion Memory
 * changes. Every part is tried even when one fails, and the first failure is thrown at the end.
 * Resolves with a sign-in that could not be ended. `startAfresh` must follow, because the open page
 * still holds what was deleted.
 */
export async function deleteDeviceData(): Promise<StillListed | null> {
  let left: StillListed | null = null;
  const failures: unknown[] = [];
  const steps = [
    // Ending a sign-in takes the credentials that go with the rest.
    async () => { left = await disconnectMemory(); },
    // The phone apps would copy the rest again until this has stopped them.
    forgetKeptData,
    ...OWN_DATABASES.map((name) => () => deleteDatabase(name)),
    async () => deleteOwnKeys(),
  ];
  for (const step of steps) await step().catch((error: unknown) => failures.push(error));
  if (failures.length) throw failures[0];
  return left;
}

/** Load Atlas as if for the first time. */
export function startAfresh(): void {
  // The page saves its last view as it closes. This listener comes after that one.
  window.addEventListener('pagehide', deleteOwnKeys);
  openWithoutMemory();
}
