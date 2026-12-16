#!/bin/sh
set -eu
# Hub binds the app's own writable directory here. Never chown its contents.
export ATLAS_MAPS_DIR=/data/maps
mkdir -p "$ATLAS_MAPS_DIR"
chown atlasmaps:atlasmaps "$ATLAS_MAPS_DIR"
chmod 700 "$ATLAS_MAPS_DIR"
su-exec atlasmaps node /opt/atlas/server.mjs &
maps_pid=$!
unset ATLAS_MAP_ADMIN
# The inventory is read at startup. Only expose the viewer once that read
# finishes, so the first open of the menu cannot race a cold proxy.
tries=0
until nc -z -w 1 127.0.0.1 8789 >/dev/null 2>&1; do
  kill -0 "$maps_pid" 2>/dev/null || exit 1
  tries=$((tries + 1))
  [ "$tries" -lt 150 ] || exit 1
  sleep 0.1
done
nginx -g 'daemon off;' &
# tini forwards termination to the group. A dead child must not leave a
# healthy-looking container with half of the viewer missing.
wait -n
exit 1
