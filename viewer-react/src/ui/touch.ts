/**
 * A finger is the main pointer. Older Chromes on Android (116 does, 120 no longer) call a touch screen
 * that also takes a pen "fine" and nothing else, so a device where nothing can hover counts as well.
 * The stylesheets ask for the same two (`test/touch-rules.test.ts`).
 */
export const TOUCH = '(pointer: coarse), (hover: none)';

/** The same on a narrow screen. */
export const PHONE = '(pointer: coarse) and (max-width: 760px), (hover: none) and (max-width: 760px)';

export const byTouch = (): boolean => globalThis.matchMedia?.(TOUCH).matches ?? false;
