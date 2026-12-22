/**
 * A second copy of what people make, in the phone app's own files.
 *
 * Drawings, scenes, scrapbook drafts and added files live in the web view's storage, which iOS and
 * Android may clear when the phone runs low on space. Outside the phone apps these do nothing.
 */

/** Put back what the web view's storage has lost. Runs before the first render. */
export async function restoreKeptData(): Promise<void> {}

/** Copy what people make from now on. */
export function keepData(): void {}

/** Delete the copy. For "Delete everything on this device". */
export async function forgetKeptData(): Promise<void> {}
