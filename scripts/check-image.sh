#!/usr/bin/env bash
# Applies the migrations from the image, as Railway does before each deployment. Then it starts
# both processes on that database and checks their health and their orderly shutdown, and that the
# api serves the panel with its security headers.
set -euo pipefail

image=${1:?usage: check-image.sh <image>}
# Longer than SHUTDOWN_LIMIT_MS (30 s), so the process and not Docker decides how it ends.
stop_timeout=40
network="check-image-$$"
database="$network-postgres"
container=''
clean_up() {
  docker rm --force --volumes $container "$database" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
trap clean_up EXIT

docker network create "$network" >/dev/null
docker run --detach --name "$database" --network "$network" \
  --env POSTGRES_USER=closy --env POSTGRES_PASSWORD=closy postgres:16 >/dev/null
# Over TCP: while it is being created, Postgres only listens on its socket.
for _ in $(seq 60); do
  docker exec "$database" pg_isready --quiet --host 127.0.0.1 --username closy && break
  sleep 0.5
done
# The migrations create this role without a login. Creating it first is what docs/despliegue.md asks.
docker exec "$database" psql --quiet --username closy \
  --command "CREATE ROLE closy_app LOGIN PASSWORD 'closy'"

# The command of .railway/railway.ts. The second time, the way both services do it, changes nothing.
for expected in 'All migrations have been successfully applied' 'No pending migrations'; do
  migrated=$(docker run --rm --network "$network" \
    --env "DATABASE_MIGRATION_URL=postgresql://closy:closy@$database:5432/closy" "$image" \
    node node_modules/prisma/build/index.js migrate deploy 2>&1) || {
    echo "migrations: $migrated" >&2
    exit 1
  }
  if [[ "$migrated" != *"$expected"* ]]; then
    echo "migrations: expected «$expected»: $migrated" >&2
    exit 1
  fi
done
echo 'migrations: applied from the image'

for name in api worker; do
  container=$(docker run --detach --network "$network" --env NODE_ENV=development \
    --env "DATABASE_URL=postgresql://closy_app:closy@$database:5432/closy" \
    "$image" node "dist/main.$name.js")
  health=''
  for _ in $(seq 40); do
    health=$(docker exec "$container" node -e \
      "fetch('http://localhost:3000/health').then((r) => r.text()).then(console.log)" 2>/dev/null) && break
    sleep 0.5
  done
  if [ "$name" = api ]; then
    page=$(docker exec "$container" node -e \
      "fetch('http://localhost:3000/').then(async (r) => console.log(r.headers.get('content-security-policy'), await r.text()))") || page=''
    if [[ "$page" != "default-src 'none'"*'<div id="root">'* ]]; then
      echo "api: does not serve the panel with its headers: «$page»" >&2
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
