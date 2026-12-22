import { forgetHistoryGrant, hasHistoryGrant } from '../auth/historyGrant.js';
import { forgetMemoryConnection } from '../memory/auth.js';
import { isNativeShell } from '../native/bridge.js';
import { historyConnectHref } from '../ui/memoryConnectHref.js';
import { clearLocalHandoff } from './localHandoff.js';
import { pendingMemoryUrl } from './rememberedMemory.js';

/** Forget the approval, or the phone apps' saved sign-in, and open Atlas without it. */
export async function disconnectMemory(): Promise<void> {
  if (hasHistoryGrant() && !forgetHistoryGrant()) {
    throw new Error('Atlas couldn’t disconnect. Check the browser’s storage settings.');
  }
  if (isNativeShell()) await forgetMemoryConnection();
  pendingMemoryUrl(null);
  clearLocalHandoff();
  window.location.replace(historyConnectHref(window.location.href));
}
