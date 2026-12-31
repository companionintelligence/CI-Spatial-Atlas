# Companion Atlas — viewer-react (Resium/CesiumJS + React-Three-Fiber WebXR)
# web viewer image. Multi-stage: build the Vite SPA, then serve the static
# bundle with nginx. Build context must be the REPO ROOT (`docker build -f
# viewer-react/Dockerfile .`), not viewer-react/ — this app resolves
# @companion-atlas/story via the npm workspace, so the root package.json and
# packages/story-schema must be in the build context.
#
# @companionintelligence/tokens is pinned in package-lock.json and fetched
# from GitHub Packages with the same short-lived token as the other private
# @companionintelligence packages. No CI-Common submodule is needed.

# CI uses the public mirror for Docker Hub images on shared runners.
ARG ATLAS_REGISTRY=docker.io
# Runs on the build machine's own processor, not emulated: only the web bundle leaves this
# stage, and it is the same for every architecture.
FROM --platform=$BUILDPLATFORM ${ATLAS_REGISTRY}/library/node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33 AS build
WORKDIR /app
COPY package*.json ./
COPY packages/story-schema/package.json packages/story-schema/tsconfig.json packages/story-schema/
COPY packages/story-schema/src packages/story-schema/src
COPY viewer-react/package.json viewer-react/
# @companionintelligence/* resolve to npm.pkg.github.com in package-lock.json, which
# needs a token even for reads. The token comes in as a BuildKit secret (never an
# ARG/ENV, so it is not in any layer) and the scope npmrc is written and removed in
# the same RUN. The build still works without the secret for registries that need none.
RUN --mount=type=secret,id=NODE_AUTH_TOKEN \
    if [ -s /run/secrets/NODE_AUTH_TOKEN ]; then \
      printf '@companionintelligence:registry=https://npm.pkg.github.com\n//npm.pkg.github.com/:_authToken=%s\n' "$(cat /run/secrets/NODE_AUTH_TOKEN)" > /root/.npmrc; \
    fi; \
    npm ci; rc=$?; rm -f /root/.npmrc; exit $rc
COPY . .
# packages/story-schema ships from its own dist/, which nothing builds
# automatically (no root lifecycle hook does this — a `prepare` script here
# once broke the CI job that installs a single workspace at a time with
# --workspaces=false, since that install never resolves story-schema's own
# `zod` dependency). Build it explicitly, every time something needs it.
RUN npm run build -w packages/story-schema
# Vite inlines import.meta.env.VITE_* at build time (see src/story/useStory.ts,
# src/renderers/CesiumStoryViewer.tsx). These are optional build-time
# defaults — `?memory=` with `#token=` or `#apiKey=` in the address still overrides at runtime,
# so a single built image can point at different Companion Memory servers per load.
ARG VITE_CESIUM_ION_TOKEN=""
# Optional trusted origin for private room comparisons. No token or path.
ARG VITE_ROOM_MEMORY_ORIGIN=""
ARG VITE_MEMORY_URL=""
ARG VITE_GEOCODER_URL=""
ARG VITE_GEOCODER_PROVIDER=""
ARG VITE_GEOCODER_EMAIL=""
# Self-hosted quantized-mesh terrain: the only terrain route that needs no
# account, and the reason renderers/terrain.ts exists. These have to be ARGs,
# not runtime ENVs — Vite inlines VITE_* at build time, so an env var on the
# running container reaches a bundle that was already compiled. The credit
# carries the DEM's own attribution, which Copernicus and every other free
# global DEM worth tiling require and only the operator can know.
ARG VITE_TERRAIN_URL=""
ARG VITE_TERRAIN_CREDIT=""
# The Atlas API this bundle uploads photos and videos to. A build arg for the
# same reason as the two above — an `environment:` entry on the running
# container reaches a bundle that was compiled hours earlier. Empty means the
# Import & export panel renders its upload control disabled and says why, which
# is the honest state of an image built without one.
ARG VITE_ATLAS_API=""
ENV VITE_CESIUM_ION_TOKEN=$VITE_CESIUM_ION_TOKEN \
    VITE_MEMORY_URL=$VITE_MEMORY_URL \
    VITE_GEOCODER_URL=$VITE_GEOCODER_URL \
    VITE_GEOCODER_PROVIDER=$VITE_GEOCODER_PROVIDER \
    VITE_GEOCODER_EMAIL=$VITE_GEOCODER_EMAIL \
    VITE_TERRAIN_URL=$VITE_TERRAIN_URL \
    VITE_TERRAIN_CREDIT=$VITE_TERRAIN_CREDIT \
    VITE_ATLAS_API=$VITE_ATLAS_API
# Everybody can read the bundle, so it gets no key to a Memory. Both are empty here
# because COPY also brings viewer-react/.env, which may have one for `npm run dev`.
# _headers is for Cloudflare. nginx would serve it as a file, and has docker/viewer-headers.conf.
RUN VITE_ATLAS_OFFLINE_MAPS=1 VITE_MEMORY_TOKEN= VITE_MEMORY_API_KEY= npm run build -w viewer-react \
    && rm -f viewer-react/dist/_headers

FROM ${ATLAS_REGISTRY}/library/nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS runtime
RUN apk add --no-cache nodejs su-exec tini \
    && adduser -D -H -u 10001 atlasmaps
COPY viewer-react/offline-maps/server.mjs /opt/atlas/server.mjs
COPY viewer-react/offline-maps/start.sh /opt/atlas/start.sh
COPY docker/viewer-headers.conf /etc/nginx/viewer-headers.conf
COPY --from=build /app/viewer-react/dist /usr/share/nginx/html
# Serve on 8080, the port that the ci-atlas listing in CI-Marketplace tells CI-Hub to
# route to ("internalPort": 8080). This image listened on 80 while it was the secondary
# viewer; now that it is *the* viewer, a Hub install would route to a dead port.
#
# An address that is no file is a 404, and so is a folder without a page, which nginx would
# call a 403. The viewer has no paths of its own: a story or a view is in the query
# (?story=, ?memory=, …). Redirects are relative, because people never see port 8080.
#
# A browser may keep a file only after asking whether it changed (no-cache), or it would show
# the old Atlas for days after an update. The build puts a hash of the content in every name
# under /assets/, so those never change. The map server sends rules of its own.
#
# Both manifests have one because stock nginx's mime.types has no mapping for .webmanifest,
# so without it they would be served as application/octet-stream. default_type applies only
# when no extension matches, which is why this is a location rule and not a `types { }` block:
# that would replace the whole inherited table and every other file would lose its type. The
# licence texts have the same rule for their .md file.
#
# No visit is logged. A link can have a token for somebody's Memory in its query, and the page
# asks for its first files with that address as the Referer. A file that is missing would put
# both into the error log, hence log_not_found.
RUN printf 'server {\n\
  listen 8080;\n\
  access_log off;\n\
  log_not_found off;\n\
  root /usr/share/nginx/html;\n\
  absolute_redirect off;\n\
  error_page 404 /404.html;\n\
  error_page 403 =404 /404.html;\n\
  include /etc/nginx/viewer-headers.conf;\n\
  add_header Cache-Control "no-cache";\n\
  gzip on;\n\
  gzip_vary on;\n\
  gzip_proxied any;\n\
  gzip_min_length 1024;\n\
  gzip_types text/css text/javascript application/javascript application/json application/manifest+json application/wasm image/svg+xml text/plain;\n\
  location = /healthz { access_log off; default_type text/plain; return 200 "ok"; }\n\
  location = /manifest.webmanifest { default_type application/manifest+json; }\n\
  location = /headset/manifest.webmanifest { default_type application/manifest+json; }\n\
  location ^~ /assets/ { include /etc/nginx/viewer-headers.conf; add_header Cache-Control "public, max-age=31536000, immutable"; }\n\
  location ^~ /licenses/ { default_type text/plain; charset utf-8; }\n\
  location ^~ /offline-maps/ { include /etc/nginx/viewer-headers.conf; access_log off; proxy_set_header Cookie ""; client_max_body_size 1k; proxy_read_timeout 300s; proxy_pass http://127.0.0.1:8789; }\n\
  location / { try_files $uri $uri/ =404; }\n\
}\n' > /etc/nginx/conf.d/default.conf \
    && nginx -t
EXPOSE 8080
CMD ["/sbin/tini", "-g", "--", "/bin/sh", "/opt/atlas/start.sh"]
