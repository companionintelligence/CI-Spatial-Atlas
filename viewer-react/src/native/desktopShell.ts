/** What the desktop app (viewer-react/desktop) adds to the viewer. */

/** Receive the map files the system opens with Atlas. Returns the function that stops it. */
export function onDesktopFileOpened(_take: (file: File) => void): () => void {
  return () => {};
}
