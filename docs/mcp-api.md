# Companion Atlas — MCP API reference

The Atlas MCP server (`server/src/mcp.ts`) is the programmatic surface for
building and publishing **4D scrapbook stories** — manually (a person in an
MCP‑capable app) or automatically (OpenClaw, Hermes, the CI agent). Every tool
operates on a `companion.atlas/story@1` document (see
[`../packages/story-schema/src/`](../packages/story-schema/src)).

See [`architecture.md` §6.1](architecture.md#61-auto-compose-flow-the-automatic-path)
for a sequence diagram of the automatic recipe below end to end.

## Transports

- **stdio** — local agents / editors:
  ```sh
  claude mcp add companion-atlas -e ATLAS_DB_PATH=/path/to/atlas.db -- node /path/to/server/dist/mcp-stdio.js
  ```
  or, equivalently, an `mcp.json`-style entry:
  ```json
  { "mcpServers": {
      "companion-atlas": { "command": "node", "args": ["/path/to/server/dist/mcp-stdio.js"],
                            "env": { "ATLAS_DB_PATH": "/path/to/atlas.db" } }
  } }
  ```
  Start the API with the same `ATLAS_DB_PATH`. It has to be a full path, without `~`. Both can
  write to the file at the same time, the link from `atlas_publish_story` opens, and the story
  is still there when the assistant has ended. Without `ATLAS_DB_PATH` a story lasts only as
  long as the assistant runs, and its link does not open. Set it in the entry, because an
  assistant may not pass on what is set in your shell. If the server is already registered
  without it, run `claude mcp remove companion-atlas` first.

  The link leads to the viewer at `http://localhost:4174`, which `npm run dev` in the repository
  root starts. The viewer reads the story from the API at `http://localhost:8787/api`. If yours
  are elsewhere, add `ATLAS_VIEWER_BASE_URL` and `ATLAS_API_BASE_URL` to the entry. The server
  needs Node.js 22.13 or newer. An API in a container keeps its file on a volume that this server
  cannot open, so use Streamable HTTP with that one.

  For the memories of a Companion Memory, add two more to the entry: `CI_MEMORY_URL`, the address
  at which you open it in a browser (`http://localhost:8642` on the same computer), and
  `CI_MEMORY_API_KEY`, a key from its settings with access to **All areas**. `atlas_query_memory`
  searches it, and `atlas_publish_story` saves a copy of the story there.
- **Streamable HTTP** — suite services, OIDC‑authenticated: `POST /mcp` on the
  `atlas-api` container. Send the Companion OIDC bearer token in
  `Authorization: Bearer <jwt>`. The hosted site at `atlas.ci.computer` has no
  `/mcp`, so use the address of your own server. Companion Memory does not let such a token
  search or save yet ([`INTEGRATION.md`](INTEGRATION.md)), so for a signed-in person
  `atlas_query_memory` ends in an error, and a published story has no copy in Memory.
  ```json
  { "mcpServers": {
      "companion-atlas": { "url": "http://localhost:8787/mcp",
                            "headers": { "Authorization": "Bearer <jwt>" } }
  } }
  ```

## Authorisation

Tools are scoped to the caller's verified OIDC subject (see
[`server/src/auth.ts`](../server/src/auth.ts)). Over Streamable HTTP the bearer
token on the `POST /mcp` request supplies that subject; over stdio the local
process is the trust boundary and tools run as the `*`-scoped dev subject. They
may read and change every story in the file, and what they create belongs to
`ATLAS_DEV_SUBJECT` (`dev-operator` unless you set it).

- **Writes** (`atlas_create_story`, `atlas_ingest_media`, `atlas_add_journey`,
  `atlas_add_scene`, `atlas_set_timeline`, `atlas_add_layer`, `atlas_auto_compose`,
  `atlas_publish_story`) need a verified subject, and the story must be one the
  caller owns — otherwise the tool returns an error result
  (`Unauthenticated: …` / `Forbidden: …`) rather than acting.
- `atlas_create_story` records the caller as the owner. The `author` input is a
  display name only; it does not confer ownership.
- **Reads** (`atlas_get_story`, `atlas_list_stories`, the `story://{id}`
  resource) follow story visibility: `public`/`unlisted` are readable by
  anyone, `private` only by its owner. Somebody else's story comes without the
  owner's account id and without the camera data of photos.
- `atlas_list_stories` gives the public stories and the caller's own, the latest
  change first, 100 at a time. An unlisted story opens by its id and is in nobody
  else's list.
- `atlas_query_memory`, `atlas_list_trips` and `atlas_get_job` need a verified subject; a job is
  readable by whoever may read its story.

## Tools

| Tool | Purpose | Key inputs |
|---|---|---|
| `atlas_create_story` | Create an empty story | `title`, `description?`, `author?` |
| `atlas_query_memory` | Find photos and videos with a place in Companion Memory, the newest first | `text?`, `bbox?` (`[west, south, east, north]`), `timeRange?` (`{ start, stop }`), `limit?` (100 unless you say otherwise, at most 500) |
| `atlas_list_trips` | The trips that Google Timeline recognized in Companion Memory, the newest first, each with its `timeRange` | none |
| `atlas_add_journey` | Add a scene for each stop of a trip, or of any time range, in one step and in time order: visits, photos and other memories with a place. Travel and the trip itself are no stops. Memories at one place a few minutes apart are one stop. A stop that the story has already is not added again | `storyId`, `timeRange` (`{ start, stop }`) |
| `atlas_ingest_media` | Add photos, image sets and videos to a story; optionally queue a 3D reconstruction | `storyId`, `sources[]`, `reconstruct?`, `defaultLocation?` |
| `atlas_get_job` | The state of a reconstruction job. Nothing works on them yet, so it stays `queued` | `jobId` |
| `atlas_add_scene` | Append a narrative scene (scrapbook page / keyframe). Without a `camera` it looks at the first of its media that has a place | `storyId`, `title`, `narrative?`, `time?`, `camera?`, `mediaIds?` |
| `atlas_set_timeline` | Set the playback clock | `storyId`, `start`, `stop`, `multiplier?`, `loop?` |
| `atlas_add_layer` | Attach a 3D‑tiles / splat / terrain / imagery / geojson layer | `storyId`, `kind`, `name?`, `uri?`, `format?`, `attribution?`, `availability?`, `opacity?`, `visible?`, `order?` |
| `atlas_auto_compose` | Put the media that have a place in order of time, as scenes with camera flights. Scenes that were added in another way stay, and media in one of them do not get a second scene. The clock of `atlas_set_timeline` stays too, and a story without one plays from its first date to its last | `storyId` |
| `atlas_get_story` | Return the full story document | `storyId` |
| `atlas_list_stories` | List the public stories and your own | `after?` (`<updatedAt>,<id>` of the last story you were given) |
| `atlas_publish_story` | Publish; returns a shareable viewer URL, and saves a copy to Companion Memory | `storyId`, `visibility?` (`unlisted` unless you say otherwise), `notify?` |

Resource: `story://{id}` returns the story JSON, subject to the same read rules.

Times are ISO‑8601: `2026-03-14`, or `2026-03-14T09:00:00Z`. A tool refuses every other
time, because a browser that cannot read it would not open the story at all.

With `text`, Companion Memory looks for places and dates among its few hundred best matches
only. For everything from a trip, leave `text` out and give the `bbox` and the `timeRange`.

Each of the `sources` is a memory the way `atlas_query_memory` gives it, or the address of a
file. The server neither copies nor reads the files. So say of an address what you know:
`{ "uri", "kind"?, "caption"?, "capturedAt"?, "location"?: { "lat", "lon" } }`. With
`defaultLocation`, sources without a place get that one. Media without a place are not part
of what `atlas_auto_compose` makes.

The address of a picture in Companion Memory opens for five minutes. After that, only a viewer
that is connected to the same Memory shows it. For a story that others open, upload the files
with `POST /api/media` first, and use the `url` in its answer.

`atlas_add_layer`'s `attribution` (`{ text, licence?, url?, onScreen? }`) is the
source credit the layer's licence requires — OpenStreetMap (ODbL), EOX (CC BY)
and OpenSeaMap (CC BY‑SA) all condition use on displaying it, so
set it whenever you attach third‑party imagery. `format` names the wire format
of `uri` (`xyz`, `tms`, `wmts`, `wms`, `geojson`, `kml`, `czml`, `3d-tiles`,
`gaussian-splat`, `quantized-mesh`) for the cases `kind` cannot stand in for —
`imagery` spans xyz/tms/wmts/wms, and `geojson` is also where kml and czml land.

## Recipes

### Automatic — "make a scrapbook map of my trip"
```text
atlas_create_story        { "title": "Iceland, March 2026" }            -> storyId
atlas_query_memory        { "bbox": [-25,63,-13,67],
                            "timeRange": {"start":"2026-03-10","stop":"2026-03-18"} } -> memories[]
atlas_ingest_media        { "storyId", "sources": memories }              -> mediaIds
atlas_auto_compose        { "storyId" }                  -> scenes with camera flights
atlas_publish_story       { "storyId", "visibility": "unlisted" }         -> viewerUrl
```
Pass the memories on as they are, because they carry the place, the date and the caption. A
`stop` without a time of day includes all of that day, month or year (UTC). One search goes
through 2,000 places at most, with or without a picture. When older ones are missing, or there
are as many as `limit`, ask again with the `capturedAt` of the oldest one as the `stop`. Leave
out the ones you have, because a memory that you pass on twice is in the story twice.

### From a trip that Google Timeline recognized
```text
atlas_list_trips          {}                                         -> trips[], each with its timeRange
atlas_create_story        { "title": "Lisbon, June 2026" }           -> storyId
atlas_add_journey         { "storyId", "timeRange": trip.timeRange } -> a scene for each stop
atlas_publish_story       { "storyId", "visibility": "unlisted" }    -> viewerUrl
```
A Memory without Google Timeline has no trips. Give `atlas_add_journey` any `timeRange`
then, such as `{ "start": "2026-06-01", "stop": "2026-06-09" }`. Each stop is one scene with
the stop's place, time and title. A memory joins the stop before it when it began during that
stop's visit, or no more than 15 minutes after it at the same place: the same place in Memory,
or within 100 m for a memory without one. A visit shows the first photo taken during it. Asked
again for the same range, it adds only the stops that are new. A stop is there already when one
of its memories has a scene of its own or is the picture of one, or when it falls within a stop
scene. A visit must also match the place. A later range that cuts a visit off does not add its photos again. When `partial` is `true`, Memory
had more in that time than one search reads and the earliest stops are missing. Ask again with
the start of the first stop as the `stop`.

### Manual — curate before publishing
```text
atlas_create_story → atlas_ingest_media → atlas_add_scene (×N, hand‑written
narrative + camera) → atlas_set_timeline → atlas_add_layer → atlas_publish_story
```

## Output

`atlas_publish_story` returns:
```json
{ "viewerUrl": "https://atlas.ci.computer/?story=https%3A%2F%2F…%2Fapi%2Fpublic%2Fstories%2Fstory_…",
  "storyJsonUrl": "https://atlas.ci.computer/api/public/stories/story_…",
  "visibility": "unlisted",
  "savedToMemory": true }
```
Opening `viewerUrl` renders the story: on the CesiumJS globe on computers and phones, on the
WebXR globe in a headset.

`savedToMemory` says whether Companion Memory has a copy now. When it is `false`,
`memoryError` says why, and the link works all the same. Publishing the story again brings
the copy up to date. Atlas cannot send the link to anybody yet: with `notify`, the answer
says `"notified": false`.

## REST parity

Most MCP tools have a REST equivalent on `atlas-api` (`server/src/api.ts`), e.g.
`POST /api/stories`, `POST /api/stories/:id/media`, `POST /api/stories/:id/scenes`,
`POST /api/stories/:id/compose`, `POST /api/stories/:id/publish`,
`GET /api/public/stories/:id` (the viewer's fetch target), `GET /api/jobs/:id`.
`atlas_query_memory`, `atlas_list_trips`, `atlas_add_journey`, `atlas_set_timeline` and
`atlas_add_layer` have none. The `media` and
`publish` routes take the same inputs as the tools, and `publish` gives the same answer. A
body that would make the story unreadable gets a 400 with `"error": "invalid_body"`. Names that
a route does not know change nothing, and the answer lists them: `"ignored": ["lat", "date"]`.
