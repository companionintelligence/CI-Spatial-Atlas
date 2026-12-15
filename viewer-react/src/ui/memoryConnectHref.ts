/**
 * The address the viewer reloads into to connect a Companion Memory: the current page with
 * `?memory=` set to the address the person typed. Null when the typed value is not an
 * http(s) base address without embedded credentials or query data, so the
 * sheet can say why instead of reloading into a broken or unsafe link.
 *
 * Pure, so the rule that decides what a visitor is connected to is testable on its own.
 */
import { memoryAddress } from '../story/rememberedMemory.js';

export function memoryConnectHref(currentHref: string, address: string): string | null {
  const memory = memoryAddress(address);
  if (!memory) return null;

  const next = new URL(currentHref);

  next.searchParams.set('memory', memory);
  // A previous Memory's URL credentials must not follow the user to a newly
  // selected server. A story link would also override this new connection.
  next.searchParams.delete('token');
  next.searchParams.delete('apiKey');
  next.searchParams.delete('story');

  return next.href;
}
