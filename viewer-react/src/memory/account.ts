/**
 * Whose work it is. A household can share one device and one Memory, with an account for each person. So what
 * somebody makes here for a Memory is filed under its address and their account on it (story/ownWork.ts).
 */
import { keyHolder } from '../auth/deviceKey.js';
import { accountIn, UNNAMED } from '../auth/tokenAccount.js';
import type { MemorySource } from './client.js';

/** The account as storage keys have it. Undefined while a phone has a key, and its Memory has never said whose that is. */
export function accountOf({ url, token }: MemorySource): string | undefined {
  if (token) return accountIn(token);
  const holder = keyHolder(url);
  return holder === null ? undefined : holder ?? UNNAMED;
}

/** The same address with and without a slash at its end is one Memory. */
export const memoryKey = (url: string): string => url.trim().replace(/\/+$/, '');

/** Where this account's drawings, scenes and layers are. Null without a Memory, and while the account is not known. */
export function workScope(memory: MemorySource | null | undefined): string | null {
  const account = memory && accountOf(memory);
  // No address has a space in it, so this is never the scope of an earlier version, which was the address alone.
  return account ? `${memoryKey(memory.url)} ${account}` : null;
}
