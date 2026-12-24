#!/bin/sh
# Starts the API as the deno user of the base image (server/Dockerfile).
set -eu
# This image used to run as root, so a volume from then still belongs to root.
chown -R deno:deno /data
exec setpriv --reuid=deno --regid=deno --init-groups \
  deno run --allow-net --allow-env --allow-read=.,/data --allow-write=/data --allow-sys dist/index.js
