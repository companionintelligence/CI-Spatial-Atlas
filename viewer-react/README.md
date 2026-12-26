# viewer-react — the consolidated Companion Atlas viewer

> **Status: this is the viewer.** These files implement the ADR-0001
> architecture (Resium/Cesium viewer + React-Three-Fiber for WebXR, one `Story`
> model). The vanilla-TS viewer that used to live in `../src` has been removed —
> this app is the only viewer, and the root `npm run dev` / `npm run build` /
> `npm test` drive it. The shell, search, inspector, time machine, map layers,
> named places, media lightbox, scrapbook, curation, download, sanitized
> sharing, live Memory loading, and in-viewer Memory sign-in are implemented
> and covered by automated checks plus Codex-browser smoke tests.
>
> **Builds from a clean checkout.** `@companionintelligence/tokens` is pinned
> in the root lockfile and fetched from GitHub Packages. Set `NODE_AUTH_TOKEN`
> to a token with package read access, then run `npm ci` and `npm run build`.
>
> This is still a pre-release build: a physical-device matrix, a screen-reader
> audit and a performance budget remain open. The embedded Memory
> sign-in (`src/memory/auth.ts`) is a recovery path for a connected CI-Server. The
> Portal sign-in (`src/auth/portalReturn.ts`, on `src/auth/portal.ts`) is off unless
> the build sets `VITE_OIDC_*`. See [`../docs/DISCOVERY.md`](../docs/DISCOVERY.md).

## Offline directions

For Android screen-lock guidance, see the [native driving build](mobile/android/offline/README.md) and [route tests](mobile/android/offline/test/RouteTest.java). Choose **Drive with screen locked** in a configured full app or open the private Android navigation edition. The following instructions cover the web navigator.

In the web app with `CI_LOCAL_ONLY=true`, open **Offline directions** in the toolbar or **Directions here** on a place card. Choose **Drive** or **Walk**, enter two places or coordinate pairs and select **Find route**. Use **Use GPS** for a current origin. Set up audio and review the route while parked. **Voice on** toggles speech. **Repeat** plays the current cue again during navigation.

Before leaving the Hub, open **Download maps to this device** → **Browse regions**, download a region, then choose **Open saved navigator** and bookmark it. You can also import a `.cimap` file with its trusted SHA-256. Repeat in each app and browser profile. Keep site storage enabled and use HTTPS or loopback. Clearing site data can remove your maps. Use **Remove** to delete a region or **Use Hub** in the full app to return to the local server.

The saved navigator uses the selected region for roads, places, tiles and routing. A browser worker computes routes from OsmAnd data. Paths can differ from the Hub. Keep the page visible and grant location access for guidance and rerouting. Use the full app with a reachable Hub for the server mode, which needs local maps, the v2 OsmAnd router and a region with roads. Follow current signs and road restrictions.

Set `CI_DEVICE_MAPS` to the absolute directory containing `catalog.json` and its matching regional files before running `npm run build`. The build packages the saved navigator separately under `/device-files/`. The [device map tests](test/deviceMaps.test.ts) cover routing constraints and pack validation. The disconnected browser replay in `test-hub/tools/device-drive.cjs` checks an offline restart, real audio output, a detour and arrival after shutting down the Hub and both app servers.

See the [directions tests](test/offlineDirections.test.ts) for profile selection, GPS drift and voice timing. The disconnected Hub replay in `test-hub/tools/driving.cjs` exercises the UI, roundabout, GPS loss, detour and arrival. English metric cues are synthesized at build preparation time using FFmpeg and the CMU Flite SLT voice. Street names appear on screen. The production build includes the checked-in recording and sample index. Run `python3 scripts/build-navigation-voice.py` to regenerate both. Test with `npm test`.

## Architecture

```
                 @companion-atlas/story  (loadStory, storyToCzml, storyEntities)
                          │
        ┌─────────────────┴──────────────────┐
   desktop / mobile                       headset (immersive-vr)
   CesiumStoryViewer (Resium)             XRStoryScene (R3F + @react-three/xr)
   CZML → Cesium Clock + 3D Tiles         same Story on a three.js globe
```

`rendererForDevice()` picks the renderer; both consume the **same** `Story` from
`@companion-atlas/story`, so there is one data path and one place to add features.

## Files

- `src/story/useStory.ts` — fetch `?story=<url>` → `loadStory` (accepts legacy
  Atlas *and* Earth-2 documents).
- `src/renderers/CesiumStoryViewer.tsx` — Resium `<Viewer>` + `<CzmlDataSource>`
  from `storyToCzml`, plus `<Cesium3DTileset>` per returned tileset. The CZML
  document packet drives the Cesium `Clock`, which `src/ui/TimeMachine.tsx`
  scrubs and `AtlasApp` mirrors into React state — 4D scrubbing is live, not
  intended.
- `src/main.tsx` — chooses the view and loads only that one. `src/mapApp.tsx` is the
  map with everything that needs Cesium, and `src/cesiumRuntime.ts` loads Cesium for it.
- `headset/index.html`, `src/renderers/xr/headsetMain.tsx` — `/headset/`, the page that
  opens in VR by itself. `quest/` has the settings of the Quest app that wraps it, and
  `scripts/patch-quest-twa.mjs` corrects what Meta's tool writes.
- `src/renderers/XRStoryScene.tsx` — R3F `<Canvas><XR>` globe rendering
  `storyEntities(story)` as pins; ports CI-Earth-2's working WebXR path.
- `src/renderers/rendererForDevice.ts` — asks for `immersive-vr`, leaves out phones and
  tablets → renderer.
  The decision itself is `src/renderers/rendererChoice.ts` (pure, unit-tested):
  `?view=ar` with `immersive-ar` support enters the same XR root in AR, and the
  flat top bar's "View in AR" control reloads with it (`src/renderers/useViewInAR.ts`).
- `src/AtlasApp.tsx` — loads the story for the map and owns the shell state.
- `src/memory/auth.ts` — obtains a short-lived CI-Server bearer after the
  in-viewer sign-in flow and keeps it scoped to the browser tab and Memory URL.
- `src/auth/portalReturn.ts` — the Companion sign-in through the Portal: starts it from the
  load screen and finishes it when the browser comes back. `src/auth/portal.ts` is the PKCE
  protocol it uses.
- `src/discovery/companion.ts` — reads the Companion Hub's resource document to find the
  Memory server when none is configured. See [`../docs/DISCOVERY.md`](../docs/DISCOVERY.md).
- `src/ui/StoryLoadError.tsx` — separates authentication failures from empty and
  unavailable stories and provides sign-in/retry recovery.
- `src/pwa/registerServiceWorker.ts`, `public/sw.js`, `public/manifest.webmanifest`,
  `public/offline/` — installable-app support: a manifest, and a service worker that
  caches nothing but its own offline pages (see "Install as a web app" in the root README).
- `scripts/build-plugins.ts` — the build steps of `vite.config.ts` that are more than a line.

## Open work

From [`../docs/CONSOLIDATION.md`](../docs/CONSOLIDATION.md):

1. ~~Drive the Cesium `Viewer` clock from the CZML doc packet~~ — **done.**
   `AtlasApp` applies the story's clock explicitly (`automaticallyTrackDataSourceClocks`
   is off, because the memory layer used to steal `clockTrackedDataSource` and leave
   the viewer a story behind) and the Time Machine reads/writes it. Left here struck
   through rather than deleted: this item outlived its truth by long enough that
   `docs/INTEGRATION.md` was still listing it as remaining work.
2. Re-establish visual regression against Resium. The old pixel-diff baselines
   covered the removed vanilla renderer's deterministic `?static=1` path;
   Cesium needs its own deterministic setup (offline imagery, ion disabled,
   locked camera and clock, masked dynamic regions, tolerant
   `maxDiffPixelRatio`). `tests/viewer.capture.ts` is the harness to build on.
3. Verify the published viewer and API images against the Hub install contract.
4. Try the Portal sign-in and the approval with a real account, end to end. The Portal
   knows both of Atlas's clients (see `docs/INTEGRATION.md` §2, §7).
