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
  searches it and `atlas_publish_story` saves a copy of the story there. It also asks it where
  home and work are, so that the link leaves out what is near them (see [Output](#output)).
- **Streamable HTTP** — suite services, OIDC‑authenticated: `POST /mcp` on the
  `atlas-api` container. Send the Companion OIDC bearer token in
  `Authorization: Bearer <jwt>`. The hosted site at `atlas.ci.computer` has no
  `/mcp`, so use the address of your own server. Companion Memory does not let such a token
  search or save yet ([`INTEGRATION.md`](INTEGRATION.md)), so for a signed-in person
  `atlas_query_memory` ends in an error. `atlas_publish_story` cannot ask where home and work
  are then, so a story with places in it is not published when the server has a Memory, unless
  the owner publishes it with `homeAndWorkUnchecked: true` (see [Home and work](#home-and-work)).
  That option is there until Companion Memory accepts such a token.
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
| `atlas_publish_story` | Publish; returns a shareable viewer URL and saves a copy to Companion Memory. The link leaves out what is near home and work | `storyId`, `visibility?` (`unlisted` unless you say otherwise), `notify?`, `putBack?` (keys from `leftOut` to share after all), `homeAndWorkUnchecked?` (publish although Memory did not say where home and work are) |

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
the stop's place, time and title. A memory joins the stop before it when it began within 300 m
during that stop's visit, or no more than 15 minutes after it at the same place in Memory
(within 100 m for a memory without one). The visit's first photo keeps its own location. Asked
again for the same range, it adds only the stops that are new. A stop is there already when one
of its memories has a scene of its own or is the picture of one, or when an existing stop
covers the same place and time. A later range that cuts a visit short does not add its photos
again. When `partial` is `true`, Memory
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

### Home and work

What leaves Atlas goes without what is near the owner's home and work. What stays with the
owner keeps everything: their own view of the story and a journey they save to their own
Companion Memory.

Whoever opens the link sees the story without what is within 300 m of the owner's home and
work: the stops there, the photos, videos and pins there and the ends of routes that lead
there or pass by. The recorded way between two stops of a journey goes whole, with the mode
recorded for that leg, so the leg shows an estimate. The copy that publishing saves in Memory
records the link, so it holds what the link shows.

Home and work come from the owner's Companion Memory: its `knownPlaces` of kind `home` or
`work`, the homes and workplaces it guessed (`knownPlaceCandidates`) and the Google Timeline
visits titled exactly `Home` or `Work`. Memory has those visits only once it imports Google
Timeline that way ([Companion-Memory#4132](https://github.com/companionintelligence/Companion-Memory/issues/4132),
in [Companion-Memory#4152](https://github.com/companionintelligence/Companion-Memory/pull/4152)).
Until then the known places and the guessed ones count. Only the owner's Memory is asked.
When somebody else publishes the story, the places from the owner's last check count. A
story with places in it that nobody checked is not published then (`403`, `"error":
"not_checked_by_owner"`).

The server keeps the homes and workplaces within 50 km of the story and where and when it
checked. What is added later (`atlas_ingest_media`, `atlas_add_scene`, `atlas_auto_compose`
and their REST routes) is checked then: those answer with `shared`, in the shape below, when
the link leaves something out. What could not be checked, because Memory did not answer or
somebody other than the owner added it, stays off the link and is listed in `notChecked`
until the next check. Publish again to bring everything up to date.

Layers (`atlas_add_layer`: GeoJSON, KML, 3D scans, pins) are shared as they are. Atlas does
not look into them. `leftOutNote` says so whenever a shared story has one.

When something was left out, the answer says what:
```json
{ "leftOut": [{ "key": "stop:photo_1", "id": "scene_auto_0", "kind": "stop", "place": "home", "title": "Leaving home" },
              { "key": "track_1@home", "id": "track_1", "kind": "route", "place": "home" }],
  "leftOutNote": "1 stop at Home is left out. A route stops short of Home." }
```
To share one of them after all, publish again with its key in `putBack`. A stop's key says
what it shows (`stop:<media ids>`, or where and when it is when it shows nothing), so the
choice stays with that stop when `atlas_auto_compose` numbers the stops again. What was put
back is in `putBack` in the answer and stays put back until `putBack` says otherwise; `[]`
leaves everything out again. A recorded way that passes both home and work stays out until
both its keys are put back; while only one is, its `putBack` entry has `"stillOutFor": ["work"]`
(or `["home"]`) and the note says so. A story without anything near home and work answers as
before, without these fields.

When the server has a Companion Memory and it does not say where home and work are (it is not
there, a request takes more than ten seconds or all of them more than thirty, it refuses, or it
knows a home without saying where), nothing is published: the tool answers with an error that
says why and the story stays as it was. `POST /api/stories/:id/publish` answers `502` with
`"error": "home_and_work_unknown"` and the same `message`. The owner can publish anyway with
`homeAndWorkUnchecked: true`; the answer then says `"homeAndWorkUnchecked": true` and the link
leaves out only what is near places from an earlier check. A story with no place in it is
published even when Memory does not answer. What is added to it later waits for a check.
Making a story `private` again always works. A publish that waited for Memory meanwhile does
not open it again (`409`, `"error": "changed_meanwhile"`). A server without a Memory publishes
as before.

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
