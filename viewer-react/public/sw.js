// Companion Atlas's service worker.
//
// Its standard behavior is:
//
//   1. It gives the browser the fetch handler some of them still look for before
//      they offer to install the app (public/manifest.webmanifest has the rest).
//   2. When a page load cannot reach the network at all (offline, or the host
//      is down), it answers with /offline/ instead of the browser's error page. For
//      /headset/, which people see only from inside VR, that is /offline/headset/.
//   3. When someone taps a nearby alert, it brings Atlas to the front and tells the page
//      which memory it was about. Chrome on Android shows alerts only through a worker.
//
// What it deliberately does NOT do, because each of these has stranded visitors on
// a stale build somewhere else, or would hold something it should never hold:
//
//   - It never caches the full app. HTML, scripts, styles, Cesium (/cesium/*, without which a
//     cached shell could show no map), globe imagery, 3D models and story files all go to
//     the network exactly as they would without a worker, so a deploy is live on the next
//     load and the HTTP cache rules of whatever serves this stay the only cache policy.
//   - It never touches a Companion Memory server, an Atlas API or a Portal sign-in: those
//     are other origins or /memory and /api paths, and a request this worker does not
//     name is left to the browser. There is no list of API paths to forget to extend.
//   - It never writes to the cache after install. The only cache entries are the few
//     files below, fetched once, so no URL a visitor opens (?memory=, ?token=, ?story=)
//     is ever stored.
//
// Retiring it: ship a sw.js that calls self.registration.unregister() and delete the
// registration in src/pwa/registerServiceWorker.ts. Until then an old copy of this file
// is harmless: it serves a static page and nothing else.
//
// Served from the site root so its scope is the whole origin.
//
// A browser fetches the precached files again only when this file changes, and the offline
// pages are not fingerprinted, so CACHE carries a fingerprint of them: the first 12 hex digits
// of a sha256 over, for each PRECACHE url in order, the url, a NUL byte, the file's bytes with
// every CR (0x0D) removed, and a NUL byte. The CRs are dropped so that a checkout with CRLF
// line endings (core.autocrlf, an editor that saves them) computes the name Linux and macOS
// CI compute. test/pwa-service-worker.test.ts recomputes it and fails, naming the value to
// paste here, when a precached file changed and this line did not.

const CACHE = 'ci-atlas-offline-67ad3e647ff5';
const OFFLINE_URL = '/offline/';
const HEADSET_OFFLINE_URL = '/offline/headset/';
const PRECACHE = [OFFLINE_URL, '/offline/offline.css', HEADSET_OFFLINE_URL, '/offline/headset/vr.js', '/offline/mark.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // `reload`: take the files from the network, not from the HTTP cache.
      .then((cache) => cache.addAll(PRECACHE.map((url) => new Request(url, { cache: 'reload' }))))
  );
  // Nothing about the app is cached, so there is no build for the new worker to
  // disagree with: it can take over at once.
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((key) => key.startsWith('ci-atlas-offline-') && key !== CACHE).map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// A navigation answered with a redirected response fails ("a redirected response was
// used for a request whose redirect mode is not 'follow'"). /offline/ is the canonical
// URL on every host this ships to, but a host that redirects it would otherwise break
// the one page this worker exists to serve.
const unredirected = (response) =>
  response.redirected
    ? new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers })
    : response;

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Only explicit installs can fetch navigator resources. Missing files during
  // a drive fail locally. This cache never contains API responses or fixes.
  const saved = (path = '/device-files/device.html') => caches.match(path, { cacheName: 'ci-device-maps-v1' });
  if (url.pathname.startsWith('/device-files/')) {
    if (request.headers?.get('X-CI-Install') === '1') return;
    event.respondWith(saved(url.pathname).then(hit => hit ?? new Response('Save a regional map in Offline directions first.', {status:503})));
    return;
  }
  const home = url.pathname === '/' && !url.search;


  if (request.mode === 'navigate') {
    // The explicitly installed navigator is a separate build without a story or
    // account. Serve it for offline home launches, never parameterized links.
    event.respondWith((async () => {
      if (home && self.navigator?.onLine === false) {
        const launch = await saved();
        if (launch) return launch;
      }
      try { return await fetch(request); }
      catch {
        if (home) {
          const launch = await saved();
          if (launch) return launch;
        }
        const offline = await caches.match(url.pathname.startsWith('/headset/') ? HEADSET_OFFLINE_URL : OFFLINE_URL);
        return offline ? unredirected(offline) : Response.error();
      }
    })());
    return;
  }

  // What the offline pages use, which must load with no network.
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  }
});

self.addEventListener('notificationclick', (event) => {
  const nearbyMemory = event.notification.data?.memoryId;
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then(async ([page]) => {
      if (!page) {
        await self.clients.openWindow('/');
        return;
      }
      page.postMessage({ nearbyMemory });
      await page.focus();
    })
  );
});
