# Connecting Atlas to the rest of Companion

How Atlas signs in through Companion Portal, reads and writes Companion Memory and runs as a Hub
app, and how to develop against them. Checked against the code of all three on 2026-12-21.

- ✅ works here and has tests
- 🟡 written and tested here, not yet run against the live service
- 🔧 a setting or change outside this repository

## 1. Local development

**Mode A: on its own (the default)** ✅

```sh
cp .env.dev.example .env.dev            # leave issuer and Memory empty
docker compose --env-file .env.dev -f docker-compose.dev.yml up postgres redis storage atlas-api
cd viewer-react && npm install && npm run dev    # :4174
```

The API runs every request as `ATLAS_DEV_SUBJECT` with every permission, and Memory queries return
nothing. Because that would give any caller every story, the server refuses to start this way unless
the environment says it is not a deployment. `docker-compose.dev.yml` sets `ATLAS_ALLOW_DEV_AUTH=1`
and the `dev` tasks set `NODE_ENV=development`, so the commands above just work. If you start the API
another way and it says "Refusing to start", set `ATLAS_ALLOW_DEV_AUTH=1`.

The viewer reads its own settings, the `VITE_*` ones, from `viewer-react/.env` and not from `.env.dev`.
After a change to `packages/story-schema`, start the stack again with `--build`: the API runs on the copy
in its image.

Uploads also need `S3_ACCESS_KEY` and `S3_SECRET_KEY` in `.env.dev`, a login for the object store that
you choose, and `VITE_ATLAS_API=http://localhost:8787/api` in `viewer-react/.env`. Without the login the
`storage` service stops and the rest still runs.

**Mode B: with a real Portal and Memory** 🟡

```sh
# .env.dev: your Portal and your Memory
COMPANION_OIDC_ISSUER=https://portal.example.com/api/auth
CI_MEMORY_URL=http://192.168.1.20:8642
```

The API runs in a container, where `localhost` is the container itself. A Memory on this computer has the
address that other devices in your network use for it.

A signed-in person's request reaches the Memory with their own token and nothing else. A Memory takes a
`companion-atlas` token only for captures (§2), so the API cannot read or save for that person yet. To try
your Memory with the API, leave the issuer empty and add `CI_MEMORY_API_KEY`, a key of that Memory with
access to **All areas**. Every request then uses it.
With an issuer the API takes uploads and changes only with a sign-in. The viewer sends it none, so its
uploads work only without an issuer.
Signing in works only when `VITE_OIDC_REDIRECT_URI` is the viewer's own address,
`http://localhost:4174/`, which the dev stack gives the API as `ATLAS_VIEWER_BASE_URL`.

## 2. Signing in through Companion Portal

The Portal (better-auth `oidcProvider`, issuer `<portal>/api/auth`) knows Atlas as two public clients:

| Client | What it is for | What a Memory lets it do |
|---|---|---|
| `companion-atlas` | Code and PKCE sign-in in the web viewer, and calls to the Atlas server | Send captures, which Atlas does not do yet |
| `companion-atlas-history` | The approval behind **Connect with Companion**: a code the person approves in the Portal, where they pick one Memory | Read the history of that Memory |

- **Atlas server** ✅ [`server/src/auth.ts`](../server/src/auth.ts) checks a `companion-atlas` token
  against the Portal's published keys, its issuer and its audience. It takes only ML-DSA-65 tokens
  (Companion Hub ADR 004), checks them with `@noble/post-quantum`
  ([`server/src/portal-ml-dsa.ts`](../server/src/portal-ml-dsa.ts)), and asks the Portal for one at every
  sign-in ([`server/src/oidc-exchange.ts`](../server/src/oidc-exchange.ts)). `PORTAL_ML_DSA_REQUIRED=off`
  accepts Ed25519 tokens too, for a Portal with no ML-DSA-65 key.
- **Connect with Companion** 🟡 [`viewer-react/src/auth/historyGrant.ts`](../viewer-react/src/auth/historyGrant.ts)
  asks the Portal for a code, sends the person to approve it, and uses the token only at the Memory
  that the Portal names. A browser keeps it for the tab, and the phone apps keep it in secure storage.
- **Sign in with Companion** 🟡 [`viewer-react/src/auth/portalReturn.ts`](../viewer-react/src/auth/portalReturn.ts)
  is offered by a web viewer that is built for one Memory (`VITE_MEMORY_URL` and `VITE_OIDC_*`) when that
  Memory asks for a sign-in. The hosted site and the phone and desktop apps leave `VITE_OIDC_*` unset.
- **A Memory's own email and password** ✅ [`viewer-react/src/memory/auth.ts`](../viewer-react/src/memory/auth.ts)
  signs in to a server address the person enters, without the Portal. In the phone apps the Memory then
  makes a key for the device ([`deviceKey.ts`](../viewer-react/src/auth/deviceKey.ts)), because its
  login token ends after a few minutes.

[`DISCOVERY.md`](DISCOVERY.md) has the order in which Atlas looks for a Memory and the build settings.

## 3. Companion Memory ✅

Memory answers GraphQL at `/graphql` (port 3030 directly, `/api/graphql` behind its proxy). An installed
Memory has only the proxy, on port 8642, and only the proxy serves the pictures.

- **Reading.** `search(input: { includeTypes: ["event"], hasLocation: true, sortBy: "time", sortOrder: "desc" })`
  returns events with a place. Atlas pages through them 100 at a time and puts them back in time order.
  The type is `"event"`: `"EventType"` returns nothing. Preview and media addresses are signed paths
  relative to the Memory. A journey that Atlas saved (`eventType: "atlas-story"`) opens as a story and is
  not shown as a memory. What Atlas saved without a date (`"atlas-place"`) has none on the map either: a place from
  a file is a memory there, and what somebody drew is a place.
- **Writing.** `createEvent` makes one event for each source. Sent again, it changes only the title, time
  and place, so `updateEvent` follows with the description and the metadata, which holds the story. An
  update replaces all of the metadata, where Memory keeps notes of its own too, so Atlas sends those back
  with it: `createEvent` answers with them. So it does with pictures that only Memory has, such as those of a
  journey that is saved again without the file they came from. `createEvent` also answers with the description,
  which Atlas replaces only if nobody has changed it since the last save. If `updateEvent` answers null, the
  person deleted the event in Memory: `restoreEvent` brings it back, and `updateEvent` is sent again.
  Everything is saved as `private`. Memory needs a date for every event, so an `atlas-place` has the day on
  which it was drawn or saved. A day without an hour is sent as 18:00, 11:00 or 04:00 UTC of that day, by
  longitude, and the item in the metadata keeps the day.
- **Which event is whose.** The `sourceId` of a drawing is its own id. Everything else from an opened file goes
  by its name, spot, date and picture, and by the name of the map file or its ids in the story: its number changes
  with a map file, and two stories can have the same ids. So a file with another name, or another story, never
  changes what this one saved. A file with the same name, or a story with the same id, is a newer version of it,
  whose text replaces the earlier one. An export sends up to 499 things and the map itself. While the page stays
  open, the next one goes on with the rest. After each the viewer loads the Memory again. "Import from Memory"
  brings things with the title, text, date and place that somebody has given them in Memory since, and journeys
  as they were saved.
- **The server.** `atlas_query_memory` searches in the same way, for words too. Publishing a story saves a
  copy with its link, and the answer says whether that worked (`savedToMemory`, `memoryError`). The story is
  published in either case ([`mcp-api.md`](mcp-api.md#output)).
- **Credentials.** `Authorization: Bearer <token>`, or `x-api-key` for a Memory key.
- **Code.** Queries and mapping are in `@companion-atlas/story` (`memory.ts`), shared by the viewer and
  the server. The server's transport is [`server/src/ci-memory-client.ts`](../server/src/ci-memory-client.ts).

## 4. Hub and Marketplace 🟡

A Hub installs Atlas from the `ci-atlas` listing in CI-Marketplace (`apps/ci-atlas`), which is the only
description of it: the viewer image, pinned by digest, with a folder for saved maps and an optional map
operator key ([`OFFLINE-MAPS.md`](OFFLINE-MAPS.md)). This copy cannot open a Memory yet: the Portal does not
answer its address, and the `ci-memory` listing lets only `https://atlas.ci.computer` in (§5). It shows
the sample, people's own maps and saved maps.

The API image (`companion-atlas-api`) is not in the listing, so a Hub's assistant cannot make stories
yet. To add it, the listing needs `hub_integration` for the issuer and the Memory, and `agents` for the
MCP address and the intents. The Hub's schemas are in
`packages/common/src/schemas/{app-info,agent-config,dynamic-compose}.ts`. The Hub does not change an
app's look; Atlas brings the colors itself (§6).

## 5. Settings outside this repository 🔧

1. **Portal.** Both clients are on its main branch, and `https://atlas.ci.computer/` is an exact
   allowed return address (`FIXED_PUBLIC_REDIRECTS`). Local, `.ts.net` and `.local` addresses need no
   entry. Any other deployed Atlas needs an entry there or in `FIRST_PARTY_APP_IDENTITIES`, through a
   change to the Portal.
2. **Memory.** `PORTAL_OIDC_ENABLED` and the entries for both clients are part of its defaults. An Atlas
   on a web address of its own must be listed in that Memory's `CORS_ALLOWED_ORIGINS`. On a Companion Hub that
   is **Companion Atlas browser origin** in the settings of Companion Memory, which takes only
   `https://atlas.ci.computer`. The phone apps' addresses are built in; the desktop app's are not yet, so the
   desktop app has no Memory connection.

## 6. Colors and type (CI-Common) ✅

The shell takes its colors and Manrope from `@companionintelligence/tokens`, at the version in
`package-lock.json`, from GitHub Packages. `npm ci` needs read access to that registry: CI uses
`GITHUB_TOKEN` and Docker a BuildKit secret.
[`viewer-react/src/theme/theme.css`](../viewer-react/src/theme/theme.css) imports the package's CSS, and
[`atlas.css`](../viewer-react/src/theme/atlas.css) maps `--atlas-*` onto the dark teal scale. There is no
light theme.

Colors drawn on the globe are hex values in TypeScript that repeat the ones in `atlas.css`; nothing
keeps the two in step. `npm run lint:canon` fails on a `--primary` that is not CI-Common's and only warns
about other hex values.

## 7. Still open

- The server keeps its own copy of the Story schema. Moving it to `@companion-atlas/story` is a breaking
  change ([`CONSOLIDATION.md`](CONSOLIDATION.md)).
- A run of the whole path against the live Portal and a Memory with located events, on real devices.
