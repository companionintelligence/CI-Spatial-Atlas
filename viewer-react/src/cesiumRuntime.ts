/**
 * Cesium itself: a script of 6 MB that vite-plugin-cesium puts beside the bundle and every
 * `import 'cesium'` in a build reads from `window.Cesium`.
 *
 * It is most of what Atlas downloads and only the map draws with it, so no page names it. main.tsx
 * loads it once it knows that this device gets the map, and a headset never does.
 */
const env = (import.meta as unknown as { env: { PROD: boolean; BASE_URL: string } }).env;

const added = (element: HTMLScriptElement | HTMLLinkElement) =>
  new Promise<void>((resolve, reject) => {
    element.addEventListener('load', () => resolve(), { once: true });
    element.addEventListener('error', () => reject(new Error('Cesium could not be loaded')), { once: true });
  });

function addStylesheet(): Promise<void> {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `${env.BASE_URL}cesium/Widgets/widgets.css`;
  const loaded = added(link);
  // First, because Atlas's own styles change some of these.
  document.head.prepend(link);
  return loaded;
}

function addScript(): Promise<void> {
  const script = document.createElement('script');
  script.src = `${env.BASE_URL}cesium/Cesium.js`;
  const loaded = added(script);
  // It stays in the page: Cesium finds its workers and pictures from the address of this element.
  document.head.append(script);
  return loaded;
}

/** Resolves when code that imports Cesium can run. `npm run dev` bundles Cesium and needs only its styles. */
export async function loadCesium(): Promise<void> {
  await Promise.all([addStylesheet(), env.PROD ? addScript() : undefined]);
}
