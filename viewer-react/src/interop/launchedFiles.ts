/**
 * Map files the computer opens with the installed web app, which public/manifest.webmanifest asks
 * for in `file_handlers`. Chrome and Edge hand them over here. Other browsers never do.
 */
interface Launch {
  files?: readonly { getFile(): Promise<File> }[];
  targetURL?: string | null;
}

interface LaunchQueue {
  setConsumer(consumer: (launch: Launch) => void): void;
}

/** Receive those files. Returns the function that stops it. */
export function onFileLaunched(take: (file: File) => void): () => void {
  const queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue;
  if (!queue) return () => {};
  const page = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
  // After a reload, Chrome hands the last launch over again.
  let repeated = page?.type === 'reload';
  let live = true;
  queue.setConsumer(({ files = [], targetURL }) => {
    if (!live) return;
    const again = repeated;
    repeated = false;
    for (const file of files) void file.getFile().then(take, () => {});
    // `launch_handler` brings the open window forward without following the link it was given.
    if (!files.length && !again && targetURL && opensSomething(targetURL) && targetURL !== page?.name) {
      window.location.assign(targetURL);
    }
  });
  return () => { live = false; };
}

/** A plain start of the app must not reload a map that is already open. */
const opensSomething = (url: string): boolean => new URL(url).search !== '';
