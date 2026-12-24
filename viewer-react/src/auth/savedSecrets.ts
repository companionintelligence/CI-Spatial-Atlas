/**
 * Secure storage for sign-ins, with a limit on the wait. A phone that has just started can take
 * seconds to answer, and "no answer yet" must not pass for "nothing saved".
 */
import { readSecret, removeSecret, writeSecret } from '../memory/nativeKeychain.js';

/** Just under readSecret's own limit, after which it answers null. */
const PATIENCE_MS = 2500;

function inTime<T, L>(work: Promise<T>, late: L): Promise<T | L> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<L>((resolve) => { timer = setTimeout(() => resolve(late), PATIENCE_MS); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/** The saved value, null when nothing is saved, or undefined while the device has not answered. */
export const readSaved = (key: string): Promise<string | null | undefined> =>
  inTime(readSecret(key).catch(() => undefined), undefined);

/** False when the device refused to save it, undefined while it has not answered. */
export const save = (key: string, value: string): Promise<boolean | undefined> =>
  inTime(writeSecret(key, value), undefined);

/** Remove saved values. Throws, in words for the person, when the device did not remove them. */
export async function forgetSaved(...keys: string[]): Promise<void> {
  const gone = await Promise.all(keys.map((key) =>
    inTime(removeSecret(key).then(() => true, () => false), false)));
  if (gone.includes(false)) throw new Error('This device could not remove your saved sign-in. Try again in a moment.');
}
