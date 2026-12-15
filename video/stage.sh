#!/usr/bin/env bash
#
# Companion Atlas's stage: the Vite dev server of viewer-react, no backend.
#
# The film uses disclosed sample stories. Imagery arrives from live providers,
# so captures need to wait for the globe and will not be byte-for-byte stable.

STAGE_PID=""

stage_up() {
  stage_down
  STAGE_PORT="$(pick_port 4174)"
  STAGE_URL="http://127.0.0.1:$STAGE_PORT"
  export APP_URL="$STAGE_URL"
  [ "$STAGE_PORT" = 4174 ] || echo "note: :4174 was busy, using :$STAGE_PORT"

  # The design tokens come from the third_party/ci-common submodule. `npm ci` is
  # not used: package-lock.json is out of sync with package.json on main today
  # (`npm ci` fails with EUSAGE), so install with `npm install`. That rewrites package-lock.json by a line;
  # do not commit it. Without the lockfile the private @companionintelligence/config
  # devDependency needs a GitHub Packages token (401), which this stage never supplies.
  ( cd "$REPO_ROOT" && git submodule update --init --depth 1 third_party/ci-common && npm install --ignore-scripts --no-audit --no-fund --silent && npm run build -w packages/story-schema --silent )

  ( cd "$REPO_ROOT/viewer-react" && exec ../node_modules/.bin/vite --host 127.0.0.1 --port "$STAGE_PORT" --strictPort ) > "$STAGE_LOG" 2>&1 &
  STAGE_PID=$!

  local code=000
  for _ in $(seq 1 60); do
    code="$(curl -sS -o /dev/null -w '%{http_code}' "$STAGE_URL/" 2>/dev/null || true)"
    [ -n "$code" ] && [ "$code" != 000 ] && break
    kill -0 "$STAGE_PID" 2>/dev/null || { echo "vite exited during startup" >&2; return 1; }
    sleep 1
  done
  [ "$code" != 000 ] || { echo "vite never answered on :$STAGE_PORT" >&2; return 1; }
  echo "stage up at $STAGE_URL"
}

stage_down() {
  if [ -n "$STAGE_PID" ] && kill -0 "$STAGE_PID" 2>/dev/null; then
    pkill -P "$STAGE_PID" 2>/dev/null || true
    kill "$STAGE_PID" 2>/dev/null || true
    wait "$STAGE_PID" 2>/dev/null || true
  fi
  # Only stop the server started by this stage. Port 4174 may belong to a
  # developer's own viewer when the runner picks the next available port.
  STAGE_PID=""
}
