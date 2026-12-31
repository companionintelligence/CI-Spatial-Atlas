/**
 * A non-identifying lookup key, for use instead of a server address, an account or a story URL (which might itself
 * contain credentials). Never use it for auth.
 *
 * In a file of its own, because the start page needs it before it loads the map (auth/tokenAccount.ts).
 */
export function fingerprint(value: string) {
  let a = 0x811c9dc5, b = 5381;
  for (const ch of value) {
    a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
    b = Math.imul(b, 33) ^ ch.charCodeAt(0);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
