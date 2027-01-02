#!/usr/bin/env bash
# A fresh workspace and loopback-only PostgreSQL instance per invocation.
set -euo pipefail
results=${UCAP_RESULTS:-}
if [[ -n "$results" ]]; then
  mkdir -p -- "$results"
  results=$(realpath -- "$results")
fi
cd "$(dirname "$0")/.."
[[ $(docker context show) == rootless ]]
for ((i=0; i<20; i++)); do
  docker info >/dev/null 2>&1 && break
  sleep 1
done
docker info --format '{{json .SecurityOptions}}' | grep -F '"name=rootless"'

node=node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e
pg=ucap-db:1d
name="ucap-evidence-$(cat /proc/sys/kernel/random/uuid)"
label="ucap.evidence.test=$name"
pending=
cleanup() {
  if [[ -n "$pending" ]]; then rm -f -- "$pending"; fi
  # Only remove resources carrying this invocation's random label.
  local owned
  owned=$(docker ps -aq --filter "label=$label")
  if [[ -n "$owned" ]]; then
    while read -r id; do docker rm -f "$id" >/dev/null; done <<<"$owned"
  fi
  if [[ $(docker volume ls -q --filter "label=$label") == "$name" ]]; then
    docker volume rm "$name" >/dev/null
  fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
docker volume create --label "$label" "$name" >/dev/null
[[ $(docker volume ls -q --filter "label=$label") == "$name" ]]
run=(docker run --rm --label "$label" --security-opt no-new-privileges)
work=(--user node --cap-drop ALL --mount "type=volume,source=$name,target=/work,volume-nocopy" -w /work)
"${run[@]}" --network none -v "$name:/work" "$node" chown node:node /work

# Install only the locked dependency tree. Build from source instead of copying host dist.
tar cf - package.json package-lock.json .npmrc tsconfig.base.json vitest.coverage.config.ts apps/*/package.json packages/*/package.json \
  packages/{core,evidence}/{tsconfig.json,src/*.ts} contracts/fixtures.json contracts/repository-sources.json \
  tests/evidence{,-pg}.test.ts tests/evidence-db-coverage-export.mjs scripts/check-evidence.sh db/001-core.sql db/003-evidence.sql |
  "${run[@]}" -i "${work[@]}" "$node" sh -ec 'tar xf -; npm ci --ignore-scripts --no-audit'
"${run[@]}" --network none "${work[@]}" "$node" node_modules/.bin/tsc -b packages/evidence

start_db() {
  POSTGRES_PASSWORD=$(openssl rand -hex 32)
  export POSTGRES_PASSWORD
  "${run[@]}" -d --name "$name" --network none --user postgres --cap-drop ALL \
    -e POSTGRES_PASSWORD -e POSTGRES_DB=ucap_evidence_test \
    --tmpfs /var/lib/postgresql:uid=70,gid=70,size=256m "$pg" >/dev/null
  for ((i=0; i<30; i++)); do
    ready && break
    sleep 1
  done
  ready
}
ready() { docker exec "$name" pg_isready -h 127.0.0.1 -U postgres -q; }
start_db
"${run[@]}" --network "container:$name" "${work[@]}" -e POSTGRES_PASSWORD \
  -e UCAP_EVIDENCE_TEST=disposable "$node" node_modules/.bin/vitest run \
  tests/evidence-pg.test.ts tests/evidence.test.ts --reporter=default --reporter=json \
  --outputFile.json=/work/evidence-tests.json
unset POSTGRES_PASSWORD

if [[ -n "$results" ]]; then
  pending=$(mktemp "$results/.evidence-tests.XXXXXXXX")
  "${run[@]}" --network none --user node --cap-drop ALL -v "$name:/work:ro" "$node" node -e '
    const report = require("/work/evidence-tests.json")
    if (!report.success || report.numPendingTests || report.numFailedTests) process.exit(1)
    for (const file of report.testResults) file.name = file.name.replace(/^\/work\//, "")
    console.log(JSON.stringify(report, null, 2))
  ' > "$pending"
  mv -T -- "$pending" "$results/evidence-tests.json"
  pending=
  # Preserve the original compiled-code check above. Repeat on an entirely
  # fresh, same-scope database with the pinned source coverage configuration.
  [[ $(docker inspect --format '{{ index .Config.Labels "ucap.evidence.test" }}' "$name") == "$name" ]]
  docker rm -f "$name" >/dev/null
  start_db
  "${run[@]}" --network "container:$name" "${work[@]}" -e POSTGRES_PASSWORD \
    -e UCAP_EVIDENCE_TEST=disposable "$node" node_modules/.bin/vitest run \
    --config vitest.coverage.config.ts --coverage --coverage.reportsDirectory=/work/evidence-db-coverage \
    tests/evidence-pg.test.ts tests/evidence.test.ts --reporter=default --reporter=json \
    --outputFile.json=/work/evidence-db-tests.json
  unset POSTGRES_PASSWORD
  pending=$(mktemp "$results/.evidence-db-coverage.XXXXXXXX")
  "${run[@]}" --network none --user node --cap-drop ALL -v "$name:/work:ro" "$node" \
    node /work/tests/evidence-db-coverage-export.mjs > "$pending"
  mv -T -- "$pending" "$results/evidence-db-coverage.json"
  pending=
fi
