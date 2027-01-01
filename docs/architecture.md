# Architecture — How Companion Atlas Works

Technical reference for the viewer, the processing server, and how the two fit
into the wider Companion Intelligence suite. Pairs with
[`docs/mcp-api.md`](mcp-api.md) (the full MCP tool reference) and
[`docs/REDESIGN.md`](REDESIGN.md) (what the viewer's UI is trying to be). For
the product direction and open-web-GIS research behind these decisions, see
[`REIMAGINE.md`](../REIMAGINE.md); for why there is one viewer rather than two,
see [`docs/adr/0001-resium-viewer-r3f-xr.md`](adr/0001-resium-viewer-r3f-xr.md).

## 1. System overview

```mermaid
flowchart LR
    subgraph Suite["Companion Intelligence suite"]
        Memory[("CI-Server memory")]
        OpenClaw["OpenClaw"]
        Hermes["Hermes"]
        OIDC["Companion OIDC"]
    end

    subgraph Atlas["Companion Atlas"]
        Viewer["Web viewer<br/>(Resium/Cesium + R3F WebXR)"]
        API["atlas-api<br/>REST + MCP server"]
        Worker["GPU reconstruction worker<br/>COLMAP / ODM / Nerfstudio"]
        Store[("Stories: SQLite or D1<br/>Files: S3 or R2")]
    end

    Memory <-- "query / save story" --> API
    Memory <-- "located search()" --> Viewer
    OpenClaw -- "MCP tool calls" --> API
    API -. "publish notify (not yet)" .-> Hermes
    OIDC -. "bearer auth" .-> API
    API <--> Store
    API -- "enqueue job" --> Worker
    Worker -- "3D Tiles / splats" --> Store
    Viewer -- "fetch Story JSON" --> API
    API -- "share URL" --> Viewer
```

Today's repo ships the **Viewer** (`viewer-react/`, two renderers over one
model — see [§2](#2-viewer-module-map) and [§3](#3-renderer-selection)) and the
**atlas-api** (`server/`), which runs as a container next to the viewer
([`docker-compose.yml`](../docker-compose.yml)) or as a Cloudflare Worker behind
atlas.ci.computer. The GPU `Worker` and the OpenClaw and Hermes connectors are
scaffolds (see [§6](#6-processing-server)). The viewer needs none of it: it opens a
sample, a file, a published story or a Companion Memory by itself
([§4](#4-where-the-story-comes-from)). The phone, desktop and headset apps are this
same viewer in a shell of their own (`viewer-react/mobile`, `viewer-react/desktop`,
`viewer-react/quest`).

## 2. Viewer module map

The viewer is a React SPA. Everything downstream of `@companion-atlas/story`
reads the *same* `Story`, so a feature is added once and both renderers get it.

```mermaid
flowchart TD
    main["main.tsx<br/>chooses the view"]
    map["mapApp.tsx<br/>Cesium, ion token, Maps key"]
    headset["headset/index.html<br/>xr/headsetMain.tsx"]
    app["AtlasApp.tsx<br/>state + composition root"]
    story["story/useStory.ts"]
    model["model/atlasModel.ts<br/>Story → view-model"]
    pkg["@companion-atlas/story<br/>loadStory · storyToCzml · storyEntities"]

    subgraph Sources["story/ + memory/"]
        places["usePlaces · useWeather · useStreetView"]
        client["memory/client.ts<br/>CI-Server GraphQL"]
    end

    subgraph Renderers["renderers/"]
        pick["rendererForDevice.ts"]
        cesium["CesiumStoryViewer.tsx<br/>Resium Viewer + CzmlDataSource"]
        xr["XRStoryScene.tsx → xr/*<br/>R3F + @react-three/xr"]
    end

    subgraph UI["ui/ + scrapbook/"]
        shell["Shell · TopBar · Rail"]
        panels["MemoryInspector · PlaceCard · TimeMachine<br/>CommandPalette · Lightbox · PeoplePanel"]
        book["scrapbook/useScrapbook.ts → book.ts<br/>localStorage draft"]
    end

    main --> pick
    pick --> map
    pick --> xr
    headset --> xr
    map --> app
    app --> story
    story --> pkg
    story --> client
    app --> model
    model --> pkg
    app --> places
    app --> cesium
    app --> shell
    app --> panels
    app --> book
```

| Module | Owns |
|---|---|
| `src/main.tsx` | Chooses the view ([§3](#3-renderer-selection)) and loads only that one, and puts back what a phone app kept: drawings, scenes and drafts before the first render, added files after it. Shows the start-up error, and asks first when the last page ended while it opened added files |
| `src/mapApp.tsx` | The map: sets `Cesium.Ion.defaultAccessToken` and the Maps key, and mounts `AtlasApp` and the list of files that Atlas opened without |
| `src/cesiumRuntime.ts` | Loads Cesium, a script beside the bundle, for the map only |
| `headset/index.html`, `src/renderers/xr/headsetMain.tsx` | `/headset/`, which opens in VR by itself. The Quest app in `viewer-react/quest` is a package of it |
| `src/AtlasApp.tsx` | Composition root — story state, selection, playback, panel wiring |
| `src/story/useStory.ts` | Resolves the `Story` from Memory, a published URL, or the bundled sample |
| `src/model/atlasModel.ts` | `Story` → the view-model the UI renders (`AtlasMemory`, place summaries, time-of-day) |
| `src/memory/client.ts` | CI-Server GraphQL: located `search()` in, stories out with `createEvent`, `updateEvent` and, for a deleted one, `restoreEvent` |
| `src/memory/account.ts` | Whose work it is. What somebody makes here for a Memory is kept under `<address> <account>`, with a fingerprint of the account that the sign-in names, or `unnamed` for an API key or a browser session |
| `src/story/ownWork.ts` | All that one account made here for a Memory: what version 1.0.0 and earlier kept under the address alone, which `ui/EarlierWork.tsx` asks about, and what a disconnect leaves or deletes |
| `src/renderers/CesiumStoryViewer.tsx` | Resium `<Viewer>` + `<CzmlDataSource>` from `storyToCzml`, one `<Cesium3DTileset>` per tileset |
| `src/renderers/xr/` | The WebXR globe: locomotion, sky shell, memory pins, wrist menu, Street View plates |
| `src/ui/` | Shell, rail, inspector, place card, time machine, command palette, lightbox |
| `src/scrapbook/book.ts` | The local scrapbook draft, kept in `localStorage` as `atlas.scrapbook.v2:<story or account>`, and how a memory from an opened file is found again. The drafts of version 0.3.4 and earlier, under `atlas.scrapbook.v1:`, are only read. `useScrapbook.ts` is its hook |
| `src/scrapbook/useJourneys.ts` | A journey in one step from a connected Memory: the trips that Google Timeline recognized and the stops of a trip or of some days, as `journeys.ts` in the story schema makes them. The scrapbook keeps the spans its stops came from, with the memories of each stop. Those are read again at each start, within the selection of the link that opened Atlas. `ui/JourneyStarter.tsx` is where somebody picks one |
| `src/scenes/` | The scenes that somebody writes themselves, kept in `localStorage` as `atlas.scenes.v1[:<address> <account>]`. `pictures.ts` finds what they show again, with the scrapbook's rules |
| `src/interop/fileNames.ts` | The names by which things from opened files are found again when a file changes, or when another one uses the same ids |
| `src/theme/` | `theme.css` (imports the canonical `tokens.css`) + the Atlas surface CSS. CSS only — the WebGL layers carry their own hex literals mirroring `atlas.css` |

## 3. Renderer selection

`rendererForDevice()` (`src/renderers/rendererForDevice.ts`) picks one of two
renderers over the same `Story`:

| Result | When | What renders |
|---|---|---|
| `xr` | `navigator.xr.isSessionSupported('immersive-vr')` resolves true and the device is not a phone or a tablet (`isHandheld` in `rendererChoice.ts`) | `XRStoryScene` — R3F + `@react-three/xr` globe (Cesium has no WebXR support) |
| `cesium` | everything else, and on any XR probe failure | `CesiumStoryViewer` — Resium/Cesium globe |

`?renderer=cesium|xr` forces either one, which is how you drive the XR path
from a desktop browser (with `iwer` emulating a headset in dev).

Imagery is chosen apart from this (`src/renderers/basemaps.ts` and `openMaps.ts`). A
build without keys draws EOX's open Sentinel-2 mosaic, over a NASA Blue Marble that
ships with the app, so there is a globe offline too. `VITE_ARCGIS_API_KEY` switches the
satellite map to Esri, and `VITE_CESIUM_ION_TOKEN` to Cesium's World Imagery with terrain
and buildings. `VITE_MAPBOX_TOKEN` and `VITE_GOOGLE_MAPS_API_KEY` add sharper basemaps, 3D
buildings and Street View.

## 4. Where the `Story` comes from

`useStory()` resolves exactly one 4D unit to render. The full order is in [DISCOVERY.md](DISCOVERY.md):

| Source | Trigger | Notes |
|---|---|---|
| **Companion Memory** | `?memory=<ci-server-url>` (+ `#token=` or `#apiKey=`), `VITE_MEMORY_URL` / `VITE_MEMORY_TOKEN`, a connection the person made, or the Memory server the Companion Hub names via `VITE_COMPANION_HUB_URL` | Real data. Queries CI-Server's located `search()` and maps it with `mediaItemsFromMemory` |
| **A published story** | `?story=<url>` | Accepts legacy Atlas *and* CI-Earth-2 documents via `loadStory` |
| **The bundled sample** | nothing configured | So the viewer renders out of the box. The viewer labels it as a sample, so nobody takes made-up places for real ones |

URL params override env vars at runtime, so one built image can point at
different Companion Memory servers per page load. A token or API key goes after the `#`, which
a browser sends to no server. Older links have it in the query. Either way it moves to the
tab's own store once read and leaves the address bar. An embed, or a page that another
site frames, ignores all three.

## 5. The 4D `Story` data model

```mermaid
erDiagram
    STORY ||--o{ MEDIA_ITEM : contains
    STORY ||--o{ SCENE : contains
    STORY ||--o{ LAYER : contains
    STORY ||--o| TIMELINE : has
    STORY ||--o| BASEMAP : has
    SCENE }o--o{ MEDIA_ITEM : references
    SCENE }o--o{ LAYER : references
    MEDIA_ITEM ||--o| DERIVED3D : "may have"

    STORY {
        string id
        string title
        string schema "companion.atlas/story@1"
        string visibility "private|unlisted|public"
    }
    MEDIA_ITEM {
        string id
        string kind "image|image-set|video|pano360|gaussian-splat|model3d|pointcloud|audio"
        string uri
        string capturedAt
        GeoPoint location
        string sourceMemoryId
    }
    SCENE {
        string id
        string title
        string narrative
        string time
        CameraPose camera
    }
    LAYER {
        string id
        string kind "imagery|terrain|3d-tiles|gaussian-splat|geojson|model|pin"
        string uri
    }
    DERIVED3D {
        string kind "3d-tiles|gaussian-splat|gltf|pointcloud"
        string uri
        string job
    }
```

Defined once as Zod in
[`packages/story-schema/src/`](../packages/story-schema/src) — the canonical
`@companion-atlas/story` package, which generates the JSON Schema
(`npm run gen:schema -w @companion-atlas/story`) and ships the normalizers
(`loadStory` reads legacy Atlas *and* CI-Earth-2 documents), the CZML converter
(`storyToCzml`), and `mediaItemsFromMemory`. The server mirrors it at runtime in
[`server/src/schema.ts`](../server/src/schema.ts). The viewer projects a `Story`
into its own view-model in
[`viewer-react/src/model/atlasModel.ts`](../viewer-react/src/model/atlasModel.ts)
(see [§2](#2-viewer-module-map)).

<a id="processing-server"></a>
## 6. Processing server

`server/` (package `@companion/atlas-server`) is the **3D processing server +
MCP API**. Full MCP tool reference: [`docs/mcp-api.md`](mcp-api.md). This
section covers the pieces mcp-api.md doesn't: the REST surface, the
ingest→reconstruct→tile pipeline, and the suite connectors.

### 6.1 Auto-compose flow (the "automatic" path)

```mermaid
sequenceDiagram
    actor Agent as OpenClaw / Hermes / any MCP client
    participant MCP as Atlas MCP server
    participant Store as StoryStore
    participant Memory as Companion Memory

    Agent->>MCP: atlas_create_story(title)
    MCP->>Store: createStory()
    MCP-->>Agent: storyId

    Agent->>MCP: atlas_query_memory(text, bbox, timeRange, limit)
    MCP->>Memory: search, 100 events at a time
    MCP-->>Agent: memories, with place, date and caption

    Agent->>MCP: atlas_ingest_media(storyId, sources = memories)
    MCP->>Store: addMedia()
    MCP-->>Agent: mediaIds

    Agent->>MCP: atlas_auto_compose(storyId)
    MCP->>Store: order media by capturedAt → scenes with camera flights

    Agent->>MCP: atlas_publish_story(storyId, visibility, putBack?)
    MCP->>Memory: the owner's known, guessed and visited homes and workplaces
    MCP->>Store: set access.visibility, keep those within 50 km and what was checked as sharing
    MCP->>Memory: save a copy of what the link shows, with its link
    MCP-->>Agent: { viewerUrl, storyJsonUrl, visibility, leftOut?, savedToMemory }
```

Everyone but the owner gets the story without what is within 300 m of the owner's home and work
and without what was added where nobody checked yet (`storyFor` in `server/src/story-view.ts`,
with `sharedCopy` from the story package). When Memory does not say where those are, nothing is
published and the answer says why, unless the owner publishes with `homeAndWorkUnchecked`. What
is added to a shared story later is checked then (`sharedAfterChange` in `server/src/publish.ts`).
The link works without the copy: when saving it fails, `savedToMemory` is `false` and
`memoryError` says why. A journey that the person saves to their own Memory from the viewer
keeps everything, since it stays with them.

### 6.2 Image/video → 3D pipeline (`server/src/pipeline.ts`)

```mermaid
flowchart LR
    Sources["images / image-set / video<br/>(addresses, or memories)"] --> Ingest
    subgraph Ingest["1. ingest()"]
        direction TB
        Exif["exiftool -json → GPS + capture time"]
        Frames["ffmpeg frame sampling + GPMF/telemetry tracks"]
    end
    Ingest --> MediaItems["MediaItem[]"]
    MediaItems --> Reconstruct
    subgraph Reconstruct["2. reconstruct()"]
        direction TB
        Photo["photogrammetry: COLMAP → OpenMVS / OpenDroneMap"]
        Splat["gaussian-splat: COLMAP poses → Nerfstudio / gsplat"]
    end
    Reconstruct --> Tile
    subgraph Tile["3. tile()"]
        direction TB
        MeshTiles["meshes → py3dtiles / 3d-tiles-tools"]
        SplatTiles["splats → SplatTransform/SOGS → KHR_gaussian_splatting 3D Tiles"]
    end
    Tile --> Derived3d["Derived3d attached to MediaItem<br/>(kind, uri, job)"]
```

Stages 2–3 run in the GPU worker container
([`docker/Dockerfile.worker`](../docker/Dockerfile.worker)); `server/src/pipeline.ts`
only orchestrates — the heavy native tools are not npm dependencies.

This is the plan, and most of it is not built. Today `ingest()` opens no file. It keeps what
the caller says of each source (kind, place, date, caption), and without a kind it goes by the
end of the file name. `reconstruct()` stores a job that nothing works on, so it stays `queued`.

### 6.3 REST endpoints (`server/src/api.ts`)

`GET /healthz` and `GET /api/public/stories/:id` are unauthenticated — the
latter is what lets the viewer load a shared story from a `?story=` URL. The
two list/fetch routes below are reachable without a token. The list shows a
stranger only the public stories. Opening one also works for an unlisted story,
because knowing its address is the permission. Whoever may not edit a story gets
it without the owner's account id and without its photos' camera data
([`server/src/story-view.ts`](../server/src/story-view.ts)). **Every mutating
route requires a verified subject** (401 otherwise) **and is scoped to the
story's owner** (403 otherwise); see
[`server/src/auth.ts`](../server/src/auth.ts). With `COMPANION_OIDC_ISSUER`
unset, every request instead runs as a single `*`-scoped dev subject. That is for
local development, and a deployed server refuses to start that way.

The Worker ([`server/src/worker.ts`](../server/src/worker.ts)) has the same routes
without `/mcp`. It also limits sign-ins, changes and stored bytes per caller.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/healthz` | Liveness check |
| `POST` | `/api/oidc/token` | Trades the code of a Portal sign-in for a token, so it needs none |
| `GET` | `/api/public/stories/:id` | **Public** — the story JSON the viewer's `?story=` loader fetches |
| `GET` | `/api/stories` | List the public stories and the caller's own, 100 at a time (`?after=<updatedAt>,<id>` for older ones) |
| `POST` | `/api/stories` | Create a story — **auth required**; the verified subject becomes the owner |
| `GET` | `/api/stories/:id` | Fetch a story (`canRead`) |
| `DELETE` | `/api/stories/:id` | Delete a story, with the uploads only it used — **auth + owner** |
| `DELETE` | `/api/account` | Delete everything kept for the caller: stories, jobs and uploads — **auth** |
| `GET` | `/api/media/config` | What an upload may be, or why uploads are off — **auth** |
| `POST` | `/api/media` | Upload one file; answers with its address — **auth** |
| `GET` | `/api/media/o/:key` | An uploaded file. Knowing the address is the permission |
| `DELETE` | `/api/media/o/:key` | Delete one — **auth**, the person who uploaded it |
| `POST` | `/api/stories/:id/media` | Add media: `sources` are addresses, or `{ uri, kind?, caption?, capturedAt?, location? }` (+ optional `reconstruct` job) — **auth + owner** |
| `POST` | `/api/stories/:id/scenes` | Append a scene — **auth + owner** |
| `POST` | `/api/stories/:id/compose` | Put located media in order of time, as scenes with camera flights — **auth + owner**. Scenes that were added in another way stay, and so does the clock. Without located media the whole story stays as it is |
| `POST` | `/api/stories/:id/publish` | Set visibility and save a copy to Companion Memory. The answer is the one of `atlas_publish_story` — **auth + owner**; does not transfer ownership |
| `GET` | `/api/jobs/:id` | Poll an ingest/reconstruct/tile job — **auth**, scoped to its story's readers |
| `POST` | `/mcp` | MCP over Streamable HTTP (stateless — one server+transport per request, built with that request's `AuthContext`, so tools are scoped to the caller). `GET` and `DELETE` answer 405, because there is no stream and no session |

A body that would make the story unreadable, such as a time in words, gets a 400 with
`"error": "invalid_body"`. The checks are the viewer's own
([`server/src/request-bodies.ts`](../server/src/request-bodies.ts)), and stricter for times:
browsers do not agree on what they read as a date. The answer to a new story, scene or media lists
the names in the body that mean nothing, as `"ignored": ["lat", "date"]`.

### 6.4 Suite connectors (`server/src/connectors.ts`)

| Connector | Env var | Role |
|---|---|---|
| `CiMemoryConnector` | `CI_MEMORY_URL`, and `CI_MEMORY_API_KEY` or `CI_MEMORY_TOKEN` | Seeds stories from geotagged memories (`query`) and saves published stories (`saveStoryMemory`). The key and the token serve only requests without a sign-in |
| `OpenClawConnector` | `OPENCLAW_URL` | To be told when a story publishes (`notifyStoryReady`); nothing is sent yet |
| `HermesConnector` | `HERMES_URL` | To deliver a published story's link (`deliver`); nothing is sent yet |

The server runs without any of them. What is missing is in
[§8](#8-known-gaps--deliberately-out-of-scope-today).

## 7. Reference tables

### 7.1 npm scripts — root (`package.json`)

| Script | Command | Purpose |
|---|---|---|
| `dev` | schema build, then `vite` in `viewer-react` | Dev server on `127.0.0.1:4174` |
| `build` | schema build, then `tsc --noEmit && vite build` | Typecheck + production bundle |
| `preview` | `vite preview` in `viewer-react` | Serve the production build locally |
| `test` | schema build, then Vitest in `packages/story-schema`, `viewer-react` and `server` | The fast gate |
| `typecheck` | schema build, then `tsc --noEmit` in `server` | Type-only check |
| `lint:canon` | `ci-lint-canon .` | Brand colour and naming lint |
| `account:new` | `tsx scripts/new-account.ts` | Write a local, git-ignored `.companion-atlas-account.json` |
| `test:ci` | `node --test` on `scripts/ci` and the offline map server | Checks the release scripts and workflows, and that every version agrees. Needs no `npm install` |

Every script has a `deno task` twin in [`deno.json`](../deno.json).
`packages/story-schema` must be built before anything that imports
`@companion-atlas/story` typechecks — that is why each root script does it
first.

### 7.2 npm scripts — server (`server/package.json`)

| Script | Command | Purpose |
|---|---|---|
| `dev` | `tsx watch src/index.ts` | REST API + MCP-over-HTTP on `:8787`, hot-reloading |
| `mcp:stdio` | `tsx src/mcp-stdio.ts` | MCP server over stdio, for local agents |
| `build` | `tsc -p tsconfig.json` | Compile to `dist/` |
| `start` | `node dist/index.js` | Run the compiled server |
| `typecheck` | `tsc -p tsconfig.json --noEmit` | Type-only check |
| `test` | `vitest run` | The API's tests |
| `worker:dev` | `wrangler dev` | The Cloudflare Worker on this machine |
| `worker:typecheck` | `tsc -p tsconfig.worker.json --noEmit` | Type-only check with the Worker's own types |
| `deploy` | `wrangler deploy` | Put the Worker online from this machine. Releases go through `deploy-cloudflare.yml` |

### 7.3 Environment variables (`.env.default`)

| Group | Variables |
|---|---|
| Viewer (build-time, Vite-inlined) | `VITE_CESIUM_ION_TOKEN`, `VITE_ARCGIS_API_KEY`, `VITE_GOOGLE_MAPS_API_KEY`, `VITE_MAPBOX_TOKEN`, `VITE_MEMORY_URL`, `VITE_MEMORY_TOKEN`, `VITE_COMPANION_HUB_URL`, `VITE_ATLAS_API`, `VITE_ATLAS_CONNECT` and `VITE_ATLAS_NEARBY` (`off` leaves the feature out) |
| Viewer sign-in through the Portal, see [DISCOVERY.md](DISCOVERY.md) | `VITE_OIDC_ISSUER`, `VITE_OIDC_CLIENT_ID`, `VITE_OIDC_REDIRECT_URI` |
| Atlas server URLs | `ATLAS_VIEWER_BASE_URL`, `ATLAS_API_BASE_URL` |
| Infrastructure | `ATLAS_DB_PATH`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` (`DATABASE_URL` and `REDIS_URL` are set for Compose, and nothing reads them yet) |
| Suite connectors | `CI_MEMORY_URL`, `CI_MEMORY_API_KEY`, `CI_MEMORY_TOKEN`, `OPENCLAW_URL`, `HERMES_URL` |
| Companion OIDC | `COMPANION_OIDC_ISSUER`, `COMPANION_OIDC_AUDIENCE`, `COMPANION_OIDC_JWKS_URI`, `ATLAS_DEV_SUBJECT` |

The viewer reads the `VITE_*` ones from `viewer-react/.env`. Docker Compose reads those that
`docker-compose.yml` names from `.env` in the root of the repository. The server itself reads
no file, only its environment.

Every `VITE_*` value is inlined into the bundle at build time and is therefore
**public**. A build with `VITE_MEMORY_TOKEN` or `VITE_MEMORY_API_KEY` stops, unless
`ATLAS_BUNDLE_MEMORY_CREDENTIALS=1` says that it is meant to carry them. The viewer image
takes neither. People sign in to their Memory in the viewer.

The `VITE_OIDC_*` variables turn on the Companion sign-in on the load screen, and with them unset nothing changes. `VITE_COMPANION_HUB_URL` turns on discovery of the Memory server, and with it unset the Memory server comes only from `VITE_MEMORY_URL`. Both are described in [DISCOVERY.md](DISCOVERY.md).

### 7.4 Docker Compose services (`docker-compose.yml`)

| Service | Image / build | Purpose | Profile |
|---|---|---|---|
| `viewer` | `viewer-react/Dockerfile` (nginx, `:8080`) | The web viewer | default |
| `atlas-api` | `server/Dockerfile` | REST + MCP server | default |
| `worker` | `docker/Dockerfile.worker` (CUDA) | The tools for GPU reconstruction (works on no job yet) | `gpu` |
| `storage` | `rustfs/rustfs` | S3-compatible object store for uploads. Needs a login that you choose | default |
| `redis` | `redis:7-alpine` | Job queue (nothing uses it yet) | default |

```sh
docker compose up viewer atlas-api storage redis          # app tier
docker compose --profile gpu up worker                     # + the tools for reconstruction
```

[`docker-compose.dev.yml`](../docker-compose.dev.yml) is the local variant: the
stores and API in containers, the viewer on the host for HMR.

## 8. Known gaps / deliberately out of scope today

- **The viewer needs GitHub Packages read access to build.**
  `@companionintelligence/tokens` is pinned at 1.0.0 in `package-lock.json`.
  `theme/theme.css` imports its CSS. CI jobs pass their `GITHUB_TOKEN` to npm,
  and the Docker build receives it through a BuildKit secret. Local builds
  need `NODE_AUTH_TOKEN` with read access. The former CI-Common submodule was
  pinned at 0.3.1, so npm fetched 1.0.0 from the registry regardless.

  A trap worth recording for whoever revisits this: aliasing the CSS specifier
  to an empty stub, or configuring postcss-import to swallow it, makes the build
  go green while shipping an app whose entire `--teal-*`/`--aqua` ramp and
  `--background` are undefined. That converts an honest hard failure into a
  silent one.
- **No pixel-diff visual regression.** The old suite covered the removed
  vanilla-TS viewer's deterministic `?static=1` path. Cesium/Resium has none —
  making it deterministic (offline imagery, ion disabled, locked camera and
  clock, masked dynamic regions, tolerant `maxDiffPixelRatio`) is open work
  from [`docs/CONSOLIDATION.md`](CONSOLIDATION.md). `viewer-react/tests/` holds
  Playwright *capture* scripts (video for docs/review), not assertions.
- **Auth: verification and authorisation are both real now; one gap remains.**
  `verifyBearer()` in [`server/src/auth.ts`](../server/src/auth.ts) does a real
  `jose.jwtVerify` against the issuer's JWKS, enforcing signature, issuer,
  audience, expiry and a usable `sub`. Authorisation is enforced on top of it:
  every mutating REST route and every MCP tool requires a verified subject
  (401 / "Unauthenticated" otherwise) and is scoped to the story's owner
  (`access.oidcSubject`) via `canWrite`, while reads stay open to
  public/unlisted stories via `canRead`. The dev bypass is now fenced off from
  deployments: `assertAuthSafeToBoot()` runs in
  [`server/src/index.ts`](../server/src/index.ts) before the port is bound and
  exits non-zero if `COMPANION_OIDC_ISSUER` is unset *and* the environment has
  not identified itself as non-deployed — `NODE_ENV=development`/`test`, or an
  explicit `ATLAS_ALLOW_DEV_AUTH=1`. The allowlist is deliberate: gating on
  `NODE_ENV === 'production'` alone would fail open on an unset `NODE_ENV`,
  which is the likeliest shape of the misconfiguration, so absence of proof is
  treated as deployed. The stdio MCP entry
  ([`server/src/mcp-stdio.ts`](../server/src/mcp-stdio.ts)) is exempt by design:
  there the local process is the trust boundary, because whoever can start it can
  already read the file that `ATLAS_DB_PATH` names.
  What is still outstanding:
  - **Portal scopes are parsed but not mapped.** `*` is the only scope
    honoured; ownership carries the model. Mapping CI-Portal's scope
    vocabulary onto Atlas operations is a deliberate follow-up — that
    vocabulary isn't defined anywhere Atlas can see yet, so a mapping written
    today would be invented rather than agreed.
- **The viewer's sign-in has not been run against a live Memory.** Its ways in are in
  [DISCOVERY.md](DISCOVERY.md): the Companion approval (`auth/historyGrant.ts`), an address
  with an email and password (`memory/auth.ts`, and in the phone apps a key of their own in
  `auth/deviceKey.ts`), and with `VITE_OIDC_*` set the Portal (`auth/portalReturn.ts`). The
  Portal token is not passed to the Atlas API: `atlasApiFromEnv` builds the upload
  configuration from `VITE_ATLAS_API` alone. So an API with `COMPANION_OIDC_ISSUER` set
  refuses uploads from the viewer, and they work only with the development stack.

- **The reconstruction pipeline is an orchestration stub.** `ingest()` in
  `server/src/pipeline.ts` reads no photo or video, and `reconstruct()` only stores a job;
  neither shells out to exiftool, COLMAP, ODM or Nerfstudio yet. The Dockerfile
  for the worker installs the real toolchain in anticipation of this.
- **Suite connectors: memory is real, OpenClaw and Hermes are not.**
  `CiMemoryConnector.query()` and `.saveStoryMemory()` in `server/src/connectors.ts` do real
  GraphQL work, through `server/src/ci-memory-client.ts`. What is missing:
  - A Memory lets a signed-in person's `companion-atlas` token neither search nor save
    ([INTEGRATION.md](INTEGRATION.md)), so both work only without a sign-in, with a key of
    the Memory: over stdio, and in the development stack.
  - The addresses of Memory's pictures open for five minutes. The viewer renews them only
    while it is connected to that Memory, so a published story needs addresses that last,
    such as those of `POST /api/media`.
  - `CiMemoryConnector.resolveMedia()` returns null: there is no lookup of a single memory.
  - `OpenClawConnector.notifyStoryReady()` and `HermesConnector.deliver()` have no transport.
    A publish with `notify` answers `"notified": false`.
