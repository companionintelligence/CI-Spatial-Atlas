# Companion Atlas — 3D processing API + MCP server image.
# Orchestration only: heavy reconstruction runs in the GPU worker image
# (../docker/Dockerfile.worker). This container stays small and CPU-only.
#
# Build context must be the REPO ROOT (`docker build -f server/Dockerfile .`,
# which is what docker-compose.yml does).
#
# Dependencies install from the root package-lock.json with `npm ci`: the same
# lockfile that CI, the Cloudflare deploy and the viewer image install from, and
# the one audits cover. This image used to run `deno install`, which does not
# read package-lock.json, so each build resolved whatever server/package.json's
# ranges allowed that day.
#
# npm ci checks the lockfile against every workspace manifest, so all of them
# are copied. Only the
# server and story-schema workspaces are installed: the viewer's WebGL
# dependencies never enter this image, and neither do the root's private
# @companionintelligence dev tools, so no registry token is needed.

# CI uses the public mirror for Docker Hub images on shared runners.
ARG ATLAS_REGISTRY=docker.io
# Runs on the build machine's own processor, not emulated: only compiled JavaScript leaves
# this stage, and it is the same for every architecture.
FROM --platform=$BUILDPLATFORM ${ATLAS_REGISTRY}/library/node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/story-schema/package.json packages/story-schema/
COPY server/package.json server/
COPY viewer-react/package.json viewer-react/
RUN npm ci --no-audit --no-fund --workspace server --workspace @companion-atlas/story

# server/src imports @companion-atlas/story (packages/story-schema), which ships
# from its own dist/, so build the schema package first.
COPY packages/story-schema/tsconfig.json packages/story-schema/
COPY packages/story-schema/src packages/story-schema/src
RUN npm run build -w packages/story-schema
COPY server/ server/
RUN npm run build -w server

# Production dependencies only, from the same lockfile, for the runtime stage.
# Stays on the target architecture: this node_modules ships in the image, and a future
# dependency may contain native code.
FROM ${ATLAS_REGISTRY}/library/node:26-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY packages/story-schema/package.json packages/story-schema/
COPY server/package.json server/
COPY viewer-react/package.json viewer-react/
RUN npm ci --no-audit --no-fund --omit=dev --workspace server \
    && mkdir -p server/node_modules

FROM ${ATLAS_REGISTRY}/denoland/deno:debian-2.9.9@sha256:e67caa938875cd44bfa65eb1eca61b5a3f8468da63180d0bdbec293523af3458 AS runtime
WORKDIR /app/server
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV ATLAS_DB_PATH=/data/atlas.db
# Same layout as the npm workspace: hoisted packages in /app/node_modules, the
# story-schema workspace at /app/packages/story-schema (linked from
# /app/node_modules/@companion-atlas/story), the server in /app/server.
COPY --from=deps /app/node_modules /app/node_modules
COPY --from=deps /app/server/node_modules ./node_modules
COPY --from=build /app/packages/story-schema/package.json /app/packages/story-schema/package.json
COPY --from=build /app/packages/story-schema/dist /app/packages/story-schema/dist
COPY --from=build /app/server/dist ./dist
COPY server/package.json server/start.sh ./
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 8787
# The container starts as root only to hand /data to the deno user, and start.sh
# then runs the server as that user, with these permissions and no others.
#
# --allow-run is not among them: pipeline.ts's exiftool-vendored calls are still
# stubs, so the running server never shells out today. ExifTool's files are here,
# because that npm package brings them, and nothing runs them. There is no ffmpeg.
# When that's wired up, install ffmpeg here and scope subprocess access to the
# vendored binary's resolved path instead of widening this to -A — verified
# locally that
#   --allow-run="<path to node_modules/exiftool-vendored.pl/bin/exiftool>"
# is sufficient (no need to grant "perl" itself), plus --allow-sys=cpus,uid,gid
# and --allow-read covering that same path and /usr/bin/perl (see PR
# description for the full verification transcript).
CMD ["/bin/sh", "start.sh"]
