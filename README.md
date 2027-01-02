<p align="center">
  <img src="https://raw.githubusercontent.com/companionintelligence/.github/main/profile/assets/icons/companion-atlas.png" width="96" height="96" alt="Companion Atlas icon">
</p>

<h1 align="center">Companion Atlas</h1>

<p align="center"><strong>Companion Atlas 3D XR Globe to review and plan your travels.</strong></p>

[![release](https://img.shields.io/github/v/release/companionintelligence/CI-Spatial-Atlas?include_prereleases&style=flat-square&label=release&color=0a6358)](https://github.com/companionintelligence/CI-Spatial-Atlas/releases)
[![platform](https://img.shields.io/badge/platform-Web%20%C2%B7%20WebXR%20%C2%B7%20iOS%20%C2%B7%20Android%20%C2%B7%20Desktop-0a6358?style=flat-square)](#apps)
[![License](https://img.shields.io/badge/license-PolyForm%20NC%201.0-0a6358?style=flat-square)](LICENSE.md)
[![Discord](https://img.shields.io/badge/chat-Discord-5865F2?style=flat-square&logo=discord&logoColor=white)](https://discord.com/invite/yQp9hwpzAa)

<p align="center"><a href="https://atlas.ci.computer">Open Atlas</a> · <a href="#quickstart">Quickstart</a> · <a href="#documentation">Documentation</a> · <a href="#license">License</a> · <a href="https://docs.ci.computer/docs/reference/open-source-systems">Systems map</a></p>

<p align="center">
  <a href="https://atlas.ci.computer"><img src="https://img.shields.io/badge/Open%20Atlas-atlas.ci.computer-0a6358?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Open Atlas at atlas.ci.computer" height="30"></a>
</p>

**Turn photos, videos and location history into a shareable 4D (3D + time)
scrapbook on a globe.** Companion Atlas is a CesiumJS globe for desktop and
mobile, a WebXR globe for headsets, and a processing server with an **MCP API**
so a person or an agent can build the same `Story`. It connects to Companion
Memory (CI-Server) and is part of the Companion Intelligence suite.

*(formerly Companion Earth; the repository was renamed from `CI-Earth` to
`Companion-Atlas`, and is now `CI-Spatial-Atlas`.)*

| | |
|---|---|
| **Try it** | [atlas.ci.computer](https://atlas.ci.computer), the [Android app](https://play.google.com/store/apps/details?id=com.companionintelligence.atlas), or a [desktop pre-release](#desktop-pre-releases) |
| **Version** | 1.0.0 — see [`CHANGELOG.md`](CHANGELOG.md) |
| **Stack** | TypeScript · React + **Resium/CesiumJS** (desktop + mobile) · React-Three-Fiber + `@react-three/xr` (WebXR) · Fastify / Hono + MCP SDK (server) · Tauri 2 (desktop) · Capacitor 8 (iOS + Android) · Docker Compose |
| **License** | [PolyForm Noncommercial 1.0.0](LICENSE.md) — free for personal, research and nonprofit use; see [§ License](#license) |

## Contents

- [Features](#features)
- [Explore the sample trip](#explore-the-sample-trip)
- [How it fits together](#how-it-fits-together)
- [Quickstart](#quickstart)
- [Apps](#apps)
- [Development](#development)
- [Documentation](#documentation)
- [License](#license)

## Features

- **One viewer, two renderers, one model.** `rendererForDevice()` picks the
  Resium/Cesium globe on computers, phones and tablets, and the
  React-Three-Fiber + `@react-three/xr` globe in a headset (Cesium has no
  WebXR). Both read the same `Story` from `@companion-atlas/story`, so a
  feature is added once, and each downloads only its own engine. Force either
  with `?renderer=cesium` or `?renderer=xr`. `/headset/` is the headset globe
  on a page of its own that opens in VR by itself.
- **Many inputs, one `Story`.** Load a URL, a local draft or a Memory query, or
  import KML, KMZ, GPX, GeoJSON or an Atlas story file. GPX waypoints, routes and
  track segments reach both the web and WebXR views. Any
  `companion.atlas/story@1` document loads via `?story=<url>`; legacy Atlas
  *and* CI-Earth-2 documents both normalize through `loadStory`. Places without a
  date show their names on the map and have a list of their own under **Memories**.
- **Your own map.** **Start my own map** opens an empty map. Its notes, drawings,
  scenes and files stay on the device.
- **Imagery, terrain and 3D buildings** from Cesium ion, each degrading on its
  own. With no key at all the globe shows EOX's open satellite mosaic, and a
  NASA Blue Marble ships with the app for when there is no network.
- **Rooftop and Street View.** 3D buildings load on demand and fly to the
  selected memory in one click; Atlas keeps an aerial view where no height is
  available. **Street View** opens an interactive panorama inside Atlas where
  Google coverage exists. Without a Google key it links to Google Maps instead.
- **Companion Memory.** Choose **Connect memories** and approve history access
  in Companion. Atlas loads the newest 2,000 memories that have a place, and says
  when there are more. An interruption keeps the pending approval usable until it
  expires. A manually entered server is a separate connection and never
  receives the Companion history grant. The separate sign-in of a viewer built for
  one Memory opens no history yet. It asks Portal for a post-quantum (ML-DSA-65)
  token, and the Atlas server accepts no other kind
  ([`docs/INTEGRATION.md`](docs/INTEGRATION.md)).
- **Spatial scrapbook.** Collect memories into a draft, let the Companion curate
  it, and save it to Memory. Saving it again updates it there.
- **Timeline playback.** Scrub or play the journey in time order with day/night
  lighting from the clock. Travel between dated stops is estimated and can be
  corrected or hidden ([`docs/SCRAPBOOK-TRAVEL.md`](docs/SCRAPBOOK-TRAVEL.md)).
- **Historical time and weather.** The clock uses the historical time zone at
  each stop. Hourly station reports and sky effects follow the photo's local
  time ([`docs/HISTORICAL-WEATHER.md`](docs/HISTORICAL-WEATHER.md)).
- **WebXR.** Grab-to-rotate and squeeze-to-zoom, memory pins, a list on the
  other hand and an immersive Street View photo sphere. The trigger, a hand's
  pinch, and a look and pinch choose pins and rows the same way: on release, and
  only what the press began on. Everything a button does is also a row in the
  list, under **Controls help**. Choose the hand that points in the comfort
  settings, or with `?hand=left` in a link. `?tiles=satellite` keeps the flat
  satellite map; older links with `?tiles=esri` still work.
- **Street View in VR.** Choose a memory, then **Street View · 360°** on the
  off hand. Push the stick up to follow a street, down for the
  opposite direction or sideways to turn 30°; B and Y step through linked
  panoramas, and **B · Find a nearby street** looks for connected imagery
  within about 72 m. A or X returns to the same place on the globe. Panoramas
  are monoscopic photos with no invented depth, dated by their capture.
- **Offline maps on a Marketplace server.** A server can save satellite imagery
  for local use in the browser and WebXR ([`docs/OFFLINE-MAPS.md`](docs/OFFLINE-MAPS.md)).
- **MCP API.** The processing server (`server/`) exposes 13 tools —
  `atlas_create_story`, `atlas_ingest_media`, `atlas_auto_compose`,
  `atlas_publish_story`, `atlas_query_memory` and more — over HTTP and stdio
  ([`docs/mcp-api.md`](docs/mcp-api.md)).

## Explore the sample trip

Open the viewer and choose **Play journey** to follow *The long way home*.
The fictional trip follows a traveler collecting sounds for a sister back
home in San Francisco. The route spans 20 chapters, with 300 dated stops and
61 credited photographs. It stays separate from your Memory data.

- Open a stop to read the journal and a sourced note about the landmark or
  its city. The second tab shows other visits and highlights the current stop.
  On phones, tap the compact preview to expand it.
- Select the weather reading for the station, distance and hourly records.
  The sample includes [archived weather](docs/HISTORICAL-WEATHER.md) for
  all 300 stops. Some hours have a temperature but no sky report.
- At a personal memory you can request a station archive or find nearby
  places. The first lookup sends up to two nearby station IDs and the year to
  Meteostat. The second sends coordinates rounded to two decimals, about a
  kilometer, to Wikipedia. Neither lookup runs automatically. Nearby results are
  suggestions.
- **Draft a scrapbook caption** starts with the details of the visit.
  [Local AI options](docs/DISCOVERY.md#caption-models) can edit the text or
  describe a photo if the device has a compatible model. Check suggestions
  before saving them. Your original memory stays intact.
- **Memories** lets you jump to a chapter or filter by title, place and date.
  Choose **Media** for photos and videos, then **Show on map** to visit the
  spot. **Places** groups repeated visits. [Photo credits](viewer-react/public/stories/credits.html)
  list the image authors, licenses and source links.
- **Search** matches your memories as you type and sends nothing. To find a
  place, choose **Look up … on the map** or the **Places** filter. The words then
  go to the server named in Search (Photon by default). Only **Share the focused
  memory’s area** adds its position rounded to 0.1° until you close Search or
  choose **Memories**. Decimal coordinates are read in the viewer. **Find the
  address** sends a pin’s coordinates rounded to four decimal places.
- Select the date in the bottom bar to pick a day, move between days with
  memories or jump to the first or last stop. Switch to UTC to compare cities.
- If an older camera saved local time as UTC, open the photo in connected
  Memory history and choose **Adjust time**. Preview the date and hour before
  choosing **Use camera time**. The original record is unchanged, and the
  correction follows you into VR in this tab
  ([how camera time works](docs/HISTORICAL-WEATHER.md#camera-time)).
- **Map** controls terrain, imagery and weather. **Street View** and
  **Rooftop** target a selection or the map center. Sites without a configured
  3D provider offer **Aerial**. Google panoramas and 3D imagery may have been
  captured on a different date.
- In the headset browser, **Details** opens the weather, place and caption
  tools before entering VR, and **Controls** picks a chapter. In VR, B and Y
  move between stops and clicking the left stick plays or pauses. The same
  controls are rows in the list on your other hand, under **Controls help**.
  The way out is also on the card beside the globe.

## How it fits together

```
media / memory ─▶ ingest ─▶ reconstruct (SfM → mesh | gaussian splat) ─▶ 3D Tiles
   MCP / REST  ─▶ Atlas API ─▶ Story (4D doc) ─▶ publish ─▶ share URL ─▶ Viewer
```

| Path | What it is |
|---|---|
| [`viewer-react/`](viewer-react) | The viewer: renders a `Story` on a Resium/Cesium globe, or the same `Story` in a headset via React-Three-Fiber. Also holds the [`desktop/`](viewer-react/desktop) (Tauri) and [`mobile/`](viewer-react/mobile) (Capacitor) shells. |
| [`packages/story-schema/`](packages/story-schema) | `@companion-atlas/story` — the 4D `Story` schema (Zod source of truth → generated JSON Schema), plus loaders for KML, GPX, GeoJSON and Memory results. |
| [`server/`](server) | Processing server + MCP API (Fastify for Node and Docker; Hono on Cloudflare Workers + D1 for [atlas.ci.computer](server/README.md#cloudflare-deployment-prod)). Runtime schema in [`server/src/schema.ts`](server/src/schema.ts). |
| [`docker-compose.yml`](docker-compose.yml) | `viewer`, `atlas-api`, `storage` (S3), `redis`, and the GPU-only reconstruction `worker`. A Companion Hub installs the viewer image from the `ci-atlas` listing in CI-Marketplace. |
| [`scripts/`](scripts) | Account setup, third-party notice generation and the release helpers under `scripts/ci` (tested by `npm run test:ci`). |
| [`video/`](video) | Storyboard and capture scripts for the product video. |

Diagrams of the system, the viewer module map and the processing server are in
[`docs/architecture.md`](docs/architecture.md).

## Quickstart

### Prerequisites

- **Node.js 26** (CI and the container images use Node 26).
- **A GitHub token with `read:packages`** on `companionintelligence`.
  `@companionintelligence/tokens` and `@companionintelligence/config` come from
  GitHub Packages, so `npm install` fails with a 401 without one:

  ```sh
  export NODE_AUTH_TOKEN=<token with read:packages>
  # or, if your gh login has the scope:
  export NODE_AUTH_TOKEN=$(gh auth token)
  ```

  In PowerShell, the last one is `$env:NODE_AUTH_TOKEN = gh auth token`.

- A browser with WebGL. WebXR needs a headset browser (or the IWER emulator in
  development).

### Local viewer

```sh
npm install
npm run dev
```

Visit `http://127.0.0.1:4174`. With no configuration the viewer opens the
bundled trip, labelled "Sample journey", on EOX's satellite map.

Under [Deno](https://deno.com) 2.9+, `deno.json` mirrors every package's npm
scripts as tasks (root, `server/`, `packages/story-schema/`, `viewer-react/`):

```sh
deno install
deno task dev
```

### Configuration

Put these in `viewer-react/.env` to go further, for `npm run dev` and `npm run build`.
Docker Compose reads the settings that `docker-compose.yml` names from `.env` in the
root of the repository. [`.env.default`](.env.default) has more of them, for terrain,
geocoder, OIDC and alternative imagery providers.

| Variable | Gets you |
|---|---|
| `VITE_CESIUM_ION_TOKEN` | Real ion World Imagery, World Terrain and OSM Buildings — free from [ion.cesium.com](https://ion.cesium.com/) |
| `VITE_ARCGIS_API_KEY` | Esri's close-up satellite pictures and maps, with an [ArcGIS](https://location.arcgis.com/) account |
| `VITE_GOOGLE_MAPS_API_KEY` | Photorealistic 3D buildings, WebXR Street View Static previews, and the web panorama when no separate embed key is set |
| `VITE_GOOGLE_STREET_TILES_KEY` | Dedicated, site-restricted Map Tiles key for immersive VR panoramas. Configure Street View Tiles quotas first. |
| `VITE_GOOGLE_MAPS_EMBED_KEY` | Optional dedicated Maps Embed API key for interactive Street View. Restrict it to the Atlas website and the Maps Embed API. |
| `VITE_MAPBOX_TOKEN` | Sharper satellite basemap |
| `VITE_GEOCODER_URL` / `VITE_GEOCODER_PROVIDER` | Place and pin lookups. For Photon use a browser-accessible origin or a path ending in `/api`, e.g. `/places/api` with a same-origin proxy that also serves `/places/reverse`. Rebuild the viewer after changes. |
| `VITE_MEMORY_URL` / `VITE_MEMORY_TOKEN` | Your real located memories from CI-Server (development only — see below) |
| `VITE_COMPANION_HUB_URL` | Your Companion Hub, which names the Memory server when `VITE_MEMORY_URL` is not set ([`docs/DISCOVERY.md`](docs/DISCOVERY.md)) |
| `VITE_ATLAS_API` | The processing server's API (e.g. `http://localhost:8787/api`), for uploads. `ATLAS_CORS_ORIGINS` on the API must name this viewer's origin. |

URL parameters override them per load: `?memory=<url>#token=<jwt>` for live
Memory, `?story=<url>` for a published story, `?renderer=cesium|xr` to force a
renderer. The token goes after the `#`, because a browser sends that part to no
server. It leaves the address bar once Atlas has read it, and is never part of a
share link or embed code. Older links with `&token=` still work, but the server
that Atlas comes from can see and log the token in them.

`VITE_*` values are baked into the public bundle. A production build therefore
**fails** if `VITE_MEMORY_TOKEN` or `VITE_MEMORY_API_KEY` is set, unless
`ATLAS_BUNDLE_MEMORY_CREDENTIALS=1` says so on purpose.

<details>
<summary><strong>Google 3D tiles and Street View keys</strong></summary>

The Cloudflare workflow supplies the existing website key to Embed only; set
the dedicated `VITE_GOOGLE_MAPS_EMBED_KEY` secret to override it. Both
renderers open Google's 3D tiles through Cesium ion unless a billing-enabled
`VITE_GOOGLE_MAPS_DIRECT_KEY` secret is configured for Map Tiles and Street
View Static. The separate Street View Tiles key permits VR without enabling
direct Google 3D.

Selecting the wrist control starts a temporary Google session and requests the
location at five decimal places. Each step loads one panorama at up to
4096 × 2048 pixels, with a maximum of 32 tiles. The viewer discards each
texture when replaced or closed. It never stores the tiles or puts panorama IDs
in a saved journey. See [Street View Tiles](https://developers.google.com/maps/documentation/tile/streetview)
and [Google Maps quotas](https://developers.google.com/maps/documentation/tile/usage-and-billing).

If a panorama fails to load, A or X returns to the globe, Y retries, and B
leaves VR for the browser panorama if one is configured. AR keeps the room
visible.

</details>

### Processing server + MCP API

```sh
cd server
npm install
npm run dev
```

This serves REST and MCP over HTTP on port 8787. For an agent on the same
computer, keep the stories in a file that both use:

```sh
npm run build --prefix ../packages/story-schema
npm run build
export ATLAS_DB_PATH="$HOME/companion-atlas/atlas.db"
claude mcp add companion-atlas -e ATLAS_DB_PATH="$ATLAS_DB_PATH" -- node "$PWD/dist/mcp-stdio.js"
npm run dev
```

Links to stories open in the viewer, which `npm run dev` in the repository root
starts. Without `ATLAS_DB_PATH` the stories an agent makes last only while it
runs, and their links do not open. To make stories from Companion Memory, the
agent needs its address and a key as well
([`docs/mcp-api.md`](docs/mcp-api.md#transports)).

Under Deno, run `deno install` from the repo root first (`server/src` depends on
the `packages/story-schema` workspace package), then `cd server && deno task dev`.
See [`server/README.md`](server/README.md) and [`docs/mcp-api.md`](docs/mcp-api.md).

### Full containerized stack

```sh
docker compose up viewer atlas-api storage redis
# the tools for 3D reconstruction, which work on no job yet (requires an NVIDIA GPU):
docker compose --profile gpu up worker
```

Building the viewer needs `NODE_AUTH_TOKEN` in your shell, as in
[Prerequisites](#prerequisites). Put the other settings in `.env` in the root of the
repository first. The API needs `COMPANION_OIDC_ISSUER`. Uploads need `S3_ACCESS_KEY`
and `S3_SECRET_KEY`, a login for the object store that you choose.

The API takes uploads only with a sign-in, which the viewer cannot send yet, so
**Add a photo or video** in the viewer stays off here. It works with the
[development stack](docs/INTEGRATION.md#1-local-development).

Stories and jobs persist on the `atlas-data` volume.

| Mode | Services | Needs |
|---|---|---|
| Viewer only | `viewer` (or `npm run dev`) | A WebGL browser |
| Processing + MCP | `atlas-api`, `storage`, `redis` | An agent pointed at the MCP endpoint |
| Reconstruction (not built yet) | Everything above plus `worker` | An NVIDIA GPU with container GPU access |

## Apps

### Desktop pre-releases

Pre-release builds for Windows, macOS and Linux are on the
[Releases](https://github.com/companionintelligence/CI-Spatial-Atlas/releases)
page. They bundle the viewer and need no server, account or map key: they open
a sample journey, labelled as one, and the files you import.

| Platform | Download | Before it opens |
| --- | --- | --- |
| Windows 10 and 11 (x64), Windows 11 on ARM | `.exe` installer; `.msi` for administrators | If unsigned: in SmartScreen, click More info, then Run anyway. |
| macOS 13.3 or later | universal `.dmg` (Apple silicon and Intel) | If not notarized: open the app once and close the message, then go to System Settings > Privacy & Security and click Open Anyway. |
| Linux, x86_64 and ARM64 | `.deb` (Ubuntu 22.04, Debian 12 and later) or `.rpm` (Fedora, openSUSE) | Installs WebKitGTK 4.1 as a dependency. |

Windows and macOS files are signed only when the release is run with signing;
unsigned ones end in `_unsigned`, and each release's notes say what is signed.
Each release includes `LICENSE.md`, `THIRD-PARTY-NOTICES.txt` and
`SHA256SUMS.txt`.

The desktop app opens the sample journey, a map of your own, and your KML, KMZ,
GPX, GeoJSON and story files. It does not connect to Companion Memory yet.
These are pre-releases, not store builds. Details:
[`viewer-react/desktop/README.md`](viewer-react/desktop/README.md).

**If you used 0.3.4 or earlier on a computer,** the new app replaces it and
starts empty, because it has a new identity. On Windows and Linux, open
**Import & export** in the old version and choose **Export story JSON** before
you install the new one. Then open that file in the new app. On a Mac the old
version cannot save a file. Rename it in Applications before you copy the new
app there, and keep it as long as you need the map you made in it.

### iOS and Android (Capacitor)

The Android app is on [Google Play](https://play.google.com/store/apps/details?id=com.companionintelligence.atlas),
for Android 7.0 or later with Android System WebView 111 or later. In the app,
**Connect to Companion Memory** takes an approval in Companion, or the address
of a Memory server you run, over HTTPS; it is experimental. The `.apk` files of
some releases up to 0.3.4 are test builds, each signed with a throwaway key, so
no other version installs over them. If you have one, uninstall it before you
install the app from Google Play. That deletes what you made in it.

The iPhone and iPad app (iOS 16.4 or later) is not on the App Store yet.

[`viewer-react/mobile/`](viewer-react/mobile) wraps the viewer's production
build in a [Capacitor](https://capacitorjs.com) shell
(`com.companionintelligence.atlas`). There is no separate mobile UI: the app
ships `viewer-react/dist`. It is a standalone npm project, not a root
workspace, so the web install and the Docker image are unaffected.

```sh
npm install                  # repo root: the web app
cd viewer-react/mobile
npm install                  # Capacitor, own lockfile
npm run build                # web build, then `cap sync` into ios/ and android/
npm run open:ios             # Xcode  (or: npm run open:android)
```

The `VITE_*` settings are baked in when the web bundle is built (there is no
`?memory=` inside the app). Toolchain requirements (Xcode 26+, Android SDK 36
and JDK 21, which an Android Studio that brings Java 25 needs beside it),
signing and the store checklist are in
[`viewer-react/mobile/README.md`](viewer-react/mobile/README.md) and
[`STORE_SUBMISSION.md`](viewer-react/mobile/STORE_SUBMISSION.md).

### Meta Quest

[`viewer-react/quest/`](viewer-react/quest) holds the settings of the Quest app
(`com.companionintelligence.atlas.quest`): an Android package, made with Meta's
bubblewrap tool, that opens `https://atlas.ci.computer/headset/` in VR on Quest 3
and 3S. It has no viewer of its own, so the website is deployed first, and a
fault in `/headset/` is a fault in the app. It is not on the Meta Horizon Store
yet. How to build and sign it is in
[`STORE_SUBMISSION.md`](viewer-react/mobile/STORE_SUBMISSION.md).

### Install as a web app (PWA)

The viewer installs as an app with no store review: serve it over HTTPS (or
`localhost`) and use the browser's install button, or choose **Install Atlas**
from More tools or XR Controls. Install has been checked in desktop Chrome only
(with a phone-sized window); Edge, Quest Browser, real Android devices and iOS
(Add to Home Screen) have not been tried. A plain-`http` LAN address stays an
ordinary web page, so put the appliance behind the Hub's Traefik TLS or a
tailnet certificate first.

| File | What it is |
|---|---|
| `viewer-react/public/manifest.webmanifest` | the app at `/`: name, colours, icons, and the map files it opens |
| `viewer-react/public/headset/manifest.webmanifest` | the app at `/headset/`, which the Quest app wraps and PICO can open straight in VR |
| `viewer-react/public/.well-known/assetlinks.json` | the Android apps that may open the site as their own: the Quest app, by the certificate it is signed with |
| `viewer-react/public/icons/` | the globe mark, as SVG and PNG |
| `viewer-react/public/sw.js` | the service worker |
| `viewer-react/public/offline/` | the pages shown when a page load cannot reach the network: `/offline/`, and `/offline/headset/`, which says it inside VR (folders, because Cloudflare redirects `.html` URLs and a navigation cannot use the redirect) |
| `viewer-react/src/pwa/registerServiceWorker.ts` | registers the worker in production builds; skipped in the Capacitor shells and inside iframes |

The worker is deliberately small. It never caches the app, Cesium, imagery,
stories or anything from a Memory server or the API, and never writes to a
cache after install. It shows `/offline/` when a page load cannot reach the
network, or `/offline/headset/` for the headset page, once Atlas has been opened
online. It also brings Atlas to the front when someone taps a nearby alert.

In Chrome and Edge on a computer, the installed app can open `.kml`, `.kmz`,
`.gpx` and `.geojson` files. The browser asks for both manifests with the
visitor's cookies, so that they also arrive behind a Hub's sign-in.

**An installed Atlas starts at `/`, so it loses URL parameters.** Every launch
from the home screen drops them, `?memory=` and `?story=` included. An address that the person
enters under **Connect memories** is kept on the device and used at the next
launch; one that came from a link is not. A bundle built with `VITE_MEMORY_URL`
(a build argument in `viewer-react/Dockerfile`) opens that Memory every time. The
copy on a Companion Hub is built without it, and cannot open the Memory of that
Hub yet ([`docs/INTEGRATION.md`](docs/INTEGRATION.md), section 4).

The image's nginx config serves `/sw.js` with `Cache-Control: no-cache` and
both manifests as `application/manifest+json`. To check
installability, run `npm run build` and `npm run preview -w viewer-react`, then
open DevTools → Application → Manifest.

<details>
<summary><strong>Retiring the service worker</strong></summary>

1. Copy [`docs/service-worker-kill-switch.js`](docs/service-worker-kill-switch.js)
   over `viewer-react/public/sw.js`. It has no fetch handler; when a browser
   installs it, it deletes the `ci-atlas-offline-*` caches and unregisters
   itself.
2. Delete the `registerServiceWorker()` call, and its import, from
   `viewer-react/src/main.tsx` and
   `viewer-react/src/renderers/xr/headsetMain.tsx`.
3. Deploy, and leave it deployed for weeks: a browser replaces its worker on a
   later visit.

A plain revert is not enough: with `/sw.js` gone, the browser's update check
gets a 404 and the old worker stays installed. While `sw.js` starts with the
marker line `// atlas:service-worker-kill-switch`, `npm run build` and the unit
tests stop requiring the offline pages, the precache list, the cache fingerprint
and the registration.

</details>

## Development

```sh
npm run dev          # schema package, then the viewer dev server on :4174
npm test             # Vitest: story-schema, viewer-react and server
npm run build        # schema package, then tsc --noEmit && vite build
npm run typecheck    # schema package, then the server
npm run test:ci      # node --test for the release helpers in scripts/ci
```

`npm test` is the fast gate and `npm run build` the pre-merge one
([`WORKFLOW.md`](WORKFLOW.md)).

There is no pixel-diff visual regression suite today; establishing baselines
against Resium is open work ([`docs/CONSOLIDATION.md`](docs/CONSOLIDATION.md)).
`viewer-react/tests/*.capture.ts` are Playwright *capture* scripts for docs
and review, not assertions:

```sh
npx playwright install chromium
npx playwright test --config=viewer-react/playwright.capture.config.js
```

`npm run account:new -- "my-account"` creates a local namespace key for scoping
scrapbook pins. It is **not** authentication; Companion OIDC replaces it as the
viewer's sign-in is wired up.

### CI and releases

Org CI policy keeps almost every workflow on manual dispatch, and nothing
publishes unless asked.

| Workflow | Runs on | What it does |
|---|---|---|
| [`critical-recovery.yml`](.github/workflows/critical-recovery.yml) | Pull requests, merges into `main`, nightly, manual | Story-persistence, Memory import and authorization tests. Except at night also: the web app builds, starts in Chrome and passes all tests, those of the server too, and the phone and desktop projects match their packages |
| [`build.yml`](.github/workflows/build.yml) | Manual | Full test suites, viewer build, and both container images (built and booted, not pushed) |
| [`deploy-cloudflare.yml`](.github/workflows/deploy-cloudflare.yml) | Manual | Builds the viewer and Worker and starts the site in Chrome; with `deploy=true`, which works only from `main`, applies D1 migrations and deploys to atlas.ci.computer. To go back, choose [Rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) for the Worker `ci-atlas-prod` in the Cloudflare dashboard. The database stays as it is |
| [`release-atlas-ui.yml`](.github/workflows/release-atlas-ui.yml) | Manual | A one-off release of the map controls alone, from pinned commits, onto the live site ([`docs/atlas-ui-release.md`](docs/atlas-ui-release.md)) |
| [`publish-image.yml`](.github/workflows/publish-image.yml) | Manual | Builds and smoke-tests `ghcr.io/companionintelligence/companion-atlas-viewer` and `-api`; with `publish=true`, which works only from `main`, pushes them. `:latest` moves only for the newest `vX.Y.Z` |
| [`desktop-build.yml`](.github/workflows/desktop-build.yml) | Manual | Tauri builds for macOS, Windows and Linux, on x64 and ARM64, and the Rust tests |
| [`mobile-build.yml`](.github/workflows/mobile-build.yml) | Manual | Debug APK and iOS Simulator `.app`, to try one build, and the Android tests on an emulator. No later build can update the APK |
| [`mobile-release.yml`](.github/workflows/mobile-release.yml) | Manual | App Store IPA and Play app bundle; `mode=sign` signs and `mode=upload` sends to TestFlight and Play internal testing, both only from `main` |
| [`native-release.yml`](.github/workflows/native-release.yml) | Manual | Desktop installers and APK. `mac_app_store=true` and `microsoft_store=true` also make the packages for those stores. `sign=true` signs, `publish=true` tags and creates the GitHub pre-release, and `mac_app_store_upload=true` sends the Mac package to App Store Connect, all three only from `main` |

```sh
# Dry run: builds every platform and keeps the files and notes on the run.
gh workflow run native-release.yml --ref main -f tag=vX.Y.Z
# Signed, and published as a pre-release (from main, with a new tag).
# Until there is an Android upload key, add -f android_signing=skip.
gh workflow run native-release.yml --ref main -f tag=vX.Y.Z -f sign=true -f publish=true
```

Start the images in the same minute, without waiting for the installers:

```sh
commit=$(gh api repos/companionintelligence/ci-spatial-atlas/commits/main --jq .sha)
gh workflow run native-release.yml --ref main -f tag=vX.Y.Z -f sign=true -f publish=true
gh workflow run publish-image.yml --ref main -f tag=vX.Y.Z -f commit="$commit" -f publish=true
```

The installer run creates the tag when it finishes, on the commit `main` had when it started.
The image run builds `commit`, pushes the images as `:sha-<short>`, and adds `:vX.Y.Z` and
`:latest` only once that tag is on the same commit. It waits up to 30 minutes after the builds:

- If the installers took longer, use **Re-run failed jobs** on the image run once the tag
  exists. Nothing is built again.
- If the installer run failed, cancel the image run. `:latest` has not moved.
- If `main` moved between the two commands, the tag is on another commit and the image run
  refuses. Start it again with only `tag`.

To build the images of a tag that already exists, leave `commit` out.

Each release is a `vX.Y.Z` tag, and the tag must match the version in every
`package.json`, `viewer-react/desktop`,
`viewer-react/mobile/ios/version.xcconfig`,
`viewer-react/quest/twa-manifest.json` and `server/src/version.ts` (see the head
of [`CHANGELOG.md`](CHANGELOG.md)). A test compares them.

### Agent customization files

- `.github/copilot-instructions.md`, `.github/instructions/vibe-loop.instructions.md`,
  `.github/agents/vibe-iteration.agent.md` and `.github/prompts/vibe-iterate.prompt.md`
  support scoped iterations gated on `npm test` and `npm run build`.
- `.claude/hooks/session-start.sh` is the Claude Code on the web equivalent: it
  runs `npm install` in a cloud session, given a `NODE_AUTH_TOKEN` with
  `read:packages` configured in the environment's settings.

## Documentation

| Doc | What's in it |
|---|---|
| [`docs/architecture.md`](docs/architecture.md) | **How it works now:** system and module diagrams, renderer selection, the `Story` schema, the processing server, reference tables and known gaps |
| [`REIMAGINE.md`](REIMAGINE.md) | Why the product is shaped this way: the open-web-GIS research, the 4D `Story` concept and the migration roadmap |
| [`docs/adr/0001-resium-viewer-r3f-xr.md`](docs/adr/0001-resium-viewer-r3f-xr.md) | Why one viewer: Resium/Cesium for desktop + mobile, R3F for WebXR |
| [`docs/mcp-api.md`](docs/mcp-api.md) | MCP tool reference for creating and publishing stories |
| [`docs/INTEGRATION.md`](docs/INTEGRATION.md) | Wiring Atlas to CI-Portal and CI-Server: OIDC, token verification and local development |
| [`docs/DISCOVERY.md`](docs/DISCOVERY.md) | Companion discovery, sign-on and local caption models |
| [`docs/SCRAPBOOK-TRAVEL.md`](docs/SCRAPBOOK-TRAVEL.md) | Playback, travel estimates, corrections and saved stories |
| [`docs/adr/0002-physical-sky.md`](docs/adr/0002-physical-sky.md) | How the sky, clouds and precipitation are drawn |
| [`docs/HISTORICAL-WEATHER.md`](docs/HISTORICAL-WEATHER.md) | Weather sources, camera time, sky effects and attribution |
| [`docs/OFFLINE-MAPS.md`](docs/OFFLINE-MAPS.md) | Server downloads, offline coverage, map licensing and 3D performance |
| [`docs/REDESIGN.md`](docs/REDESIGN.md) | What the viewer's UI is trying to be |
| [`docs/CONSOLIDATION.md`](docs/CONSOLIDATION.md) | The CI-Earth-2 consolidation plan and what is still open |
| [`docs/change-evidence.md`](docs/change-evidence.md) | Change and release evidence |
| [`server/README.md`](server/README.md) | Running and extending the processing server, and the Cloudflare deployment |
| [`viewer-react/desktop/README.md`](viewer-react/desktop/README.md) | The Tauri desktop shell |
| [`viewer-react/mobile/README.md`](viewer-react/mobile/README.md) | The Capacitor iOS + Android shell and store submission |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | How to contribute, and the licence terms for contributions |
| [`SECURITY.md`](SECURITY.md) | How to report a security problem |
| [`CHANGELOG.md`](CHANGELOG.md) | Notable changes by version |
| [`THIRD_PARTY.md`](THIRD_PARTY.md) · [`CREDITS.md`](CREDITS.md) · [`NOTICE.md`](NOTICE.md) | Third-party software, credits and notices |

[`ARCHITECTURE.md`](ARCHITECTURE.md) and [`GDD.md`](GDD.md) are the original
research and design papers, kept for their reasoning; parts are superseded by
the docs above.

## License

Companion Atlas uses the [PolyForm Noncommercial License 1.0.0](https://polyformproject.org/licenses/noncommercial/1.0.0)
— free to run, fork, and modify for personal, research, and other noncommercial
use. Companion Atlas is a free, public Companion Intelligence app. See
[`LICENSE.md`](LICENSE.md) and [`docs/License-FAQ.md`](docs/License-FAQ.md) for
the specifics. The sample photographs, the globe picture and the weather data
keep their own licences; see [`NOTICE.md`](NOTICE.md). The research in [`REIMAGINE.md`](REIMAGINE.md) surveys
open-source tools (CesiumJS, COLMAP, OpenDroneMap, Nerfstudio, etc.) that
Companion Atlas integrates with or is inspired by — those projects retain their
own licenses.

For licensing inquiries or support: [support documentation](https://docs.ci.computer/docs/troubleshooting/getting-help)
or **hello@ci.computer**.
