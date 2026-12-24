# @companion-atlas/story

The **canonical 4D `Story` schema** for Companion Atlas — the single source of
truth that consolidates the two prior, divergent data models:

| Prior model | Where | What it was good at |
|---|---|---|
| Companion-Atlas `Story` | `src/atlas/schema.ts` + `server/src/schema.ts` (Zod) | pipeline-centric `media[]` + `layers[]`; schema-discriminated identity |
| CI-Earth-2 `Scrapbook` | `packages/scrapbook` (JSON-Schema-first) | typed `items[]`; a working **CZML converter** |

This package keeps Atlas's `schema: "companion.atlas/story@1"` identity and its
`media[]`/`layers[]`, **adds** Earth-2's typed `items[]`, ports the **CZML
converter**, and provides **normalizers** so a document of *either* legacy shape
loads and validates. The two historical sample documents both round-trip in the
test suite.

## What's inside

- **`schema.ts`** — Zod is the single source of truth; TS types are inferred
  from it; `schema/story.schema.json` (JSON Schema 2020-12) is **generated**
  from it (`npm run gen:schema`) — no second hand-maintained model.
- **`normalize.ts`** — `detectFormat`, `loadStory(unknown)` (detect → normalize
  → validate), `storyEntities(story)` (the merged renderable entity list),
  `timelineBounds`, `normalizeCamera`.
- **`czml.ts`** — `storyToCzml(story)` → `{ czml, tilesets }` for CesiumJS
  `Clock` playback (tilesets de-duplicated by URL; splats/3D-Tiles returned
  separately to load as `Cesium3DTileset`s). This is the **data layer** the
  viewer's Phase-2 work wires the Cesium `Clock` to.
- **`geojson.ts`** — `geoJsonToStory` / `geoJsonToItems`: every RFC-7946
  geometry type (including `GeometryCollection` and the `Multi*` forms) plus
  simplestyle-spec styling, mapped onto canonical items.
- **`kml.ts`** — `kmlToStory` / `kmlToItems`: Placemarks, `MultiGeometry`,
  `Folder` nesting, `Style`/`StyleMap` (KML's `aabbggrr` colours converted
  correctly), and — the part Google Earth handles badly — `TimeStamp`,
  `TimeSpan`, `gx:Track` and `gx:MultiTrack` (one track for each part), all
  landing on `Item.time` / `track.path` so an import drives the Atlas clock.
  KMZ is refused with a clear error; the viewer unzips it first
  (`viewer-react/src/interop/kmz.ts`).
- **`gpx.ts`** — `gpxToStory` / `gpxToItems`: waypoints, routes and tracks of a
  GPX 1.0 or 1.1 file, with their times and heights.
- **`mapFile.ts`** — what these three readers share. `pointAt` takes only
  degrees, brings longitudes into ±180 and leaves out heights that no place
  has. `dateIn` gives ISO 8601 that every browser reads, and nothing where a
  program knew no date. `decodeText` reads UTF-8, UTF-16 and the encoding that
  an XML file names.
- **`plainText.ts`** — `plainText(text, isHtml?)`: the words of a description.
  KML, GPX and GeoJSON files often hold HTML there; the parsers above keep its
  words, line breaks and link addresses, and nothing that a page could run.
- **`kml-export.ts`** — `storyToKml(story)`: a KML 2.2 document covering
  points, lines, polygons and tracks, with times and styles. A day stays a day,
  an open time span stays open, and a time without a date is left out. Google
  Earth reads a description as HTML, so words like `<this>` are written so that
  they stay words.

  Import and export both go through the **model**, never through renderer
  entities: content that lands in `Story` is exportable, collectable, and drawn
  by *both* the Cesium and WebXR renderers. `Cesium.GeoJsonDataSource` /
  `KmlDataSource` would have been shorter and a dead end.
- **`memory.ts`** — `mediaItemsFromMemory(graphqlResult)` + `LOCATED_MEDIA_QUERY`:
  CI-Server Companion Memory → canonical `MediaItem[]` (ported from CI-Earth-2's
  live PR #8 integration — the only working Memory wiring across either build).
- **`validate.ts`** — `validateStory`, `assertStory`.

A time can be a day, a month or a year (`2024-05-01`, `2024-05`, `2024`), and
Atlas shows just that. `0001-01-01`, `0000-01-01`, `-000001-11-30` and
`9999-12-31` mean that there is no date. A year before 0 or after 9999 needs a
sign and six digits, such as `-000044-03-15` for 45 BC.

## Use

```ts
import { loadStory, storyToCzml, storyEntities, mediaItemsFromMemory } from '@companion-atlas/story';

const story = loadStory(await (await fetch(url)).json()); // accepts Atlas OR Earth-2 docs
const { czml, tilesets } = storyToCzml(story);            // → CesiumJS clock + tilesets

import { kmlToStory, storyToKml, geoJsonToStory } from '@companion-atlas/story';

const trip = kmlToStory(await (await fetch(kmlUrl)).text()); // times and styles included
const kml  = storyToKml(trip);                               // and back out again
```

## Scripts

```sh
npm install
npm test          # vitest — both legacy samples load, CZML + memory mapping,
                  #          GeoJSON/KML import, KML round-trip
npm run typecheck # tsc --noEmit
npm run build     # → dist/ (js + d.ts)
npm run gen:schema# → schema/story.schema.json from the Zod source
```

## Who consumes this

- **Viewer** (`viewer-react/`) — `loadStory` + `storyToCzml` drive the Resium
  (Cesium) viewer's `Clock`; `storyEntities` feed the R3F/WebXR globe.
- **Server** (`server/`) — replaces the hand-mirrored `server/src/schema.ts`;
  `mediaItemsFromMemory` backs the `atlas_query_memory` connector.

See [`docs/CONSOLIDATION.md`](../../docs/CONSOLIDATION.md) and
[`docs/adr/0001-resium-viewer-r3f-xr.md`](../../docs/adr/0001-resium-viewer-r3f-xr.md).
