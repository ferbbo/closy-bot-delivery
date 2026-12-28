#!/usr/bin/env bash
# Starts both processes from the same image and checks their health and their orderly shutdown,
# and that the api serves the panel.
set -euo pipefail

image=${1:?usage: check-image.sh <image>}
# Longer than SHUTDOWN_LIMIT_MS (30 s), so the process and not Docker decides how it ends.
stop_timeout=40
container=''
trap '[ -z "$container" ] || docker rm --force "$container" >/dev/null' EXIT

for name in api worker; do
  container=$(docker run --detach --env NODE_ENV=development "$image" node "dist/main.$name.js")
  health=''
  for _ in $(seq 40); do
    health=$(docker exec "$container" node -e \
      "fetch('http://localhost:3000/health').then((r) => r.text()).then(console.log)" 2>/dev/null) && break
    sleep 0.5
  done
  if [ "$name" = api ]; then
    page=$(docker exec "$container" node -e \
      "fetch('http://localhost:3000/').then((r) => r.text()).then(console.log)") || page=''
    if [[ "$page" != *'<div id="root">'* ]]; then
      echo "api: does not serve the panel: «$page»" >&2
      exit 1
    fi
  fi
  docker stop --timeout "$stop_timeout" "$container" >/dev/null
  code=$(docker inspect --format '{{.State.ExitCode}}' "$container")
  if [ "$health" != "{\"status\":\"ok\",\"process\":\"$name\"}" ] || [ "$code" != 0 ]; then
    echo "$name: health «$health», exit code $code" >&2
    docker logs "$container" >&2
    exit 1
  fi
  docker rm "$container" >/dev/null
  container=''
  echo "$name: healthy and stops cleanly"
done
