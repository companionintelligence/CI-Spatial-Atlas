# Companion Atlas — processing server + MCP API

The 3D processing server for Companion Atlas: a Fastify REST API and an MCP
server that build, store, and publish 4D scrapbook stories, plus the
orchestration for the image/video → 3D reconstruction pipeline and the
Companion Intelligence suite connectors.

> Scaffold status: the container stores stories and jobs in a durable SQLite file; local development uses an in-memory store unless `ATLAS_DB_PATH` is set. Auth verifies Companion OIDC tokens once `COMPANION_OIDC_ISSUER` is set. Reconstruction
> only stores jobs so far, and nothing works on them. See
> [`../REIMAGINE.md`](../REIMAGINE.md) for the roadmap. Heavy native tools
> (COLMAP, OpenDroneMap, Nerfstudio, ffmpeg) are **not** npm deps — they are in
> `../docker/Dockerfile.worker`.

## Run locally

```sh
npm install
npm run dev            # REST API + MCP-over-HTTP on :8787
# or the stdio MCP server for local agents:
npm run mcp:stdio
```

Build the schema package, which the server imports, and the server. Then register the stdio
server with Claude Code, and start the API with the same file:
```sh
npm run build --prefix ../packages/story-schema
npm run build
export ATLAS_DB_PATH="$HOME/companion-atlas/atlas.db"
claude mcp add companion-atlas -e ATLAS_DB_PATH="$ATLAS_DB_PATH" -- node "$PWD/dist/mcp-stdio.js"
npm run dev
```
Links to stories open in the viewer, which `npm run dev` in the repository root starts. Without
`ATLAS_DB_PATH` the stories an assistant makes last only as long as it runs, and their links do
not open. [`../docs/mcp-api.md`](../docs/mcp-api.md#transports) has the details.

Or under Deno (`deno.json` mirrors the npm scripts as tasks; run from the repo
root so the `@companion-atlas/story` workspace dependency resolves):

```sh
deno install            # once, from the repo root
cd server
deno task dev            # REST API + MCP-over-HTTP on :8787
deno task test            # vitest, run under Deno's npm/Node compat
```

The container (`server/Dockerfile`) starts with `start.sh`, which gives `/data`
to the `deno` user and then runs the compiled server as that user with a scoped
permission set (`--allow-net --allow-env --allow-read=.,/data
--allow-write=/data --allow-sys`). There is no `--allow-run`, since
`src/pipeline.ts`'s `exiftool-vendored` calls are still orchestration stubs.
The image has the files of ExifTool, which come with that npm package, but
nothing runs them. It has no ffmpeg. See the Dockerfile's comments for the exact
`--allow-run` scoping to add once that's wired up.

The container sets `ATLAS_DB_PATH=/data/atlas.db`. Mount `/data` on a named
volume (as `docker-compose.yml` does); a container started in production mode
without `ATLAS_DB_PATH` refuses to boot rather than silently losing stories at
restart. The SQLite file and write-ahead log stay on that volume. This does not
make unfinished reconstruction jobs run.

## Layout

| File | Responsibility |
|---|---|
| `src/schema.ts` | Zod runtime mirror of the `Story` schema |
| `src/store.ts` | `StoryStore` + `JobStore` interfaces and local in-memory implementation |
| `src/store-sqlite.ts` | Durable implementation in one SQLite file, which the API and the stdio server may share |
| `src/store-d1.ts` | Durable Cloudflare implementation (tables in `migrations/`) |
| `src/story-view.ts` | What a reader who is not the owner gets to see of stories |
| `src/erase.ts` | Deleting a story or an account, uploads included |
| `src/object-store.ts` | Upload limits and object keys; `object-store-s3.ts` and `object-store-r2.ts` keep the files |
| `src/mcp.ts` | **MCP API** — the tool surface (see `../docs/mcp-api.md`) |
| `src/api.ts` | REST API + the public `GET /api/public/stories/:id` viewer endpoint |
| `src/request-bodies.ts` | What the story routes and tools accept, so that the viewer can open what they store |
| `src/compose.ts` | Auto‑composition (time ordering, flight pacing) |
| `src/publish.ts` | Publishing: who may open a story, its links, and the copy in Companion Memory |
| `src/pipeline.ts` | ingest → reconstruct → tile orchestration |
| `src/connectors.ts` | CI‑Server memory, and OpenClaw and Hermes, to which nothing is sent yet |
| `src/auth.ts` | Companion OIDC bearer verification |
| `src/index.ts` | Entry: Fastify + Streamable‑HTTP MCP at `/mcp` |
| `src/mcp-stdio.ts` | Entry: stdio MCP transport |
| `src/worker.ts` | Entry: Cloudflare Worker (see below) |

## Who sees what, and how it goes away

- `GET /api/stories` lists the public stories and your own, the latest change
  first, 100 at a time. For the next page add `?after=<updatedAt>,<id>` of the
  last one. An `unlisted` story opens for whoever has its link and is in nobody
  else's list.
- Somebody else's story comes without the owner's account id and without the
  camera data that came with a photo. The address of a photo uploaded before 1.0.0
  still holds that id.
- `DELETE /api/media/o/<key>` deletes one upload, `DELETE /api/stories/<id>` a
  story with the uploads only it used, and `DELETE /api/account` all stories,
  jobs and uploads of the caller. A browser may keep a copy of a photo for up to
  an hour. Jobs that nothing has touched for 30 days are deleted as well.

## Configuration

The server reads its settings from the environment and no `.env` file. Set them in the
shell, or for Docker Compose in the `.env` of the repository's root.
See [`../.env.default`](../.env.default) for `CI_MEMORY_URL`, optional
`CI_MEMORY_TOKEN` / `CI_MEMORY_API_KEY`, `OPENCLAW_URL`,
`HERMES_URL`, `COMPANION_OIDC_*`, and `S3_*`. The token and the key serve only requests
without a sign-in: a signed-in caller reaches the Memory with their own token alone.
`ATLAS_VIEWER_BASE_URL` has to be the address people open the viewer at, because a
sign-in that comes back to any other address is refused.
With no OIDC issuer set, auth is off and every request runs as a single dev subject.
The server then answers only this computer, unless `HOST` names another address.
The server refuses to start that way unless `NODE_ENV` is `development` or `test`, or
`ATLAS_ALLOW_DEV_AUTH=1` is set (`assertAuthSafeToBoot` in `src/auth.ts`). The Cloudflare
Worker refuses such requests instead (see below).

## Cloudflare deployment (prod)

`wrangler.toml` + `src/worker.ts` are a **second, parallel entry point** —
not a replacement for the Fastify server above — for a standalone deployment
at `https://atlas.ci.computer`. One Worker (`ci-atlas-prod`) serves the
`viewer-react` build as static assets and this REST API surface at `/api/*`,
against D1 (`src/store-d1.ts`) and R2 (`src/object-store-r2.ts`) instead of
SQLite and an S3 store.

An address that is neither a file nor a route answers 404, with
`viewer-react/public/404.html` or, under `/api/`, as JSON. The headers of the
files are in `viewer-react/public/_headers`. One account may store 1 GB and make
60 changes a minute, and one address may sign in 20 times a minute
(`[[ratelimits]]` in `wrangler.toml`). The container has none of these limits:
its storage and its network belong to whoever runs it.

**Deliberately out of scope** — see `wrangler.toml` and `worker.ts`'s header
comments for the full reasoning:
- The MCP tool surface (`mcp.ts`) — OpenClaw/Hermes/agents keep using the
  containerized Fastify server's `/mcp`.
- Real 3D reconstruction (`pipeline.ts`'s `reconstruct()`) — COLMAP,
  OpenDroneMap, and Nerfstudio need a GPU worker container Workers cannot
  run. Reconstruct jobs enqueue here but nothing drains them.

`COMPANION_OIDC_ISSUER` has to stay set in `wrangler.toml`'s `[vars]`: without
it the Worker refuses every `/api/*` request with a 500, the same rule
`assertAuthSafeToBoot()` enforces once at process boot for the Fastify
server, applied per-request since a Worker has no boot phase.

```sh
# From the repo root. The website's licence notices list the Quest package too, because that app is the website.
node scripts/third-party-notices.mjs --scope web,quest --strict --out /tmp/atlas-notices
ATLAS_NOTICES_DIR=/tmp/atlas-notices npm run build   # builds viewer-react/dist
cd server
npx wrangler d1 migrations apply ci-atlas-prod --remote   # first: the new code needs its tables
npm run deploy         # wrangler deploy
```

In CI, `.github/workflows/deploy-cloudflare.yml` does both when it is dispatched from `main`
with `deploy=true`, given the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets of the
`production` environment. Without it, a run builds and bundles the Worker with `--dry-run` and
changes nothing.

`routes` in `wrangler.toml` attaches `atlas.ci.computer` to the Worker on deploy, so the token
needs access to the `ci.computer` zone. Without that, attach the domain once in the Cloudflare
dashboard (Workers & Pages → `ci-atlas-prod` → Settings → Domains & Routes).
