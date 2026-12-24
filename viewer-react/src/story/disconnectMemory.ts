import { endHistoryGrant } from '../auth/historyGrant.js';
import { endMemoryConnection, nativeMemoryUrl } from '../memory/auth.js';
import { historyConnectHref, memorySettingsHref } from '../ui/memoryConnectHref.js';
import { clearLocalHandoff } from './localHandoff.js';
import { forgetMemoryUrl, pendingMemoryUrl } from './rememberedMemory.js';

/** A sign-in that Atlas has forgotten but could not end, and the page where the person can. */
export interface StillListed {
  kind: 'approval' | 'key';
  href: string | null;
}

export const APPROVAL_LEFT: StillListed = { kind: 'approval', href: 'https://hub.ci.computer/user-settings?tab=devices' };
export const keyLeft = (memoryUrl: string | undefined): StillListed =>
  ({ kind: 'key', href: memoryUrl ? memorySettingsHref(memoryUrl, 'api-keys') : null });

/**
 * End the approval, or the phone apps' own sign-in, where it was given, and forget it here either
 * way, along with the address. Resolves with what could not be ended. `openWithoutMemory` finishes
 * the job.
 */
export async function disconnectMemory(): Promise<StillListed | null> {
  const memoryUrl = nativeMemoryUrl();
  const [approvalEnded, keyEnded] = await Promise.all([endHistoryGrant(), endMemoryConnection()]);
  pendingMemoryUrl(null);
  forgetMemoryUrl();
  await clearLocalHandoff();
  if (!approvalEnded) return APPROVAL_LEFT;
  return keyEnded ? null : keyLeft(memoryUrl);
}

/** Load Atlas again with nothing of the last connection in its address. */
export function openWithoutMemory(): void {
  window.location.replace(historyConnectHref(window.location.href));
}
