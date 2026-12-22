/** Eight random hex digits. An old host without `crypto` gets them from `Math.random`. */
function digits(): string {
  const { crypto } = globalThis as { crypto?: Crypto };
  if (!crypto?.getRandomValues) return Math.random().toString(16).slice(2, 10).padEnd(8, '0');
  return Array.from(crypto.getRandomValues(new Uint8Array(4)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * A new id: `prefix` with a random end.
 *
 * What people make here is exported, opened on another device and joined with other people's work,
 * so nobody knows every id it will meet. A counted id meets its twin there, and one of the two is lost.
 */
export function randomId(prefix: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  let id = prefix + digits();
  while (used.has(id)) id += digits();
  return id;
}
