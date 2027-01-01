#!/usr/bin/env bash
# Verify the local rootless Docker environment. No UCAP code or credentials required.
set -euo pipefail

cd "$HOME"
[[ $(id -u) != 0 && $(docker context show) == rootless ]] || {
  echo 'Run as the regular Ubuntu user with the rootless Docker context.' >&2
  exit 1
}
# The WSL user service can still be starting on a cold launch.
for ((i=0; i<20; i++)); do
  docker info >/dev/null 2>&1 && break
  sleep 1
done
docker info --format '{{json .SecurityOptions}}' | grep -F '"name=rootless"'
docker version --format 'Docker Engine {{.Server.Version}}'
docker compose version

project="ucap-check-$(cat /proc/sys/kernel/random/uuid)"
compose() {
  docker compose --env-file /dev/null -p "$project" -f - "$@" <<'YAML'
services:
  db:
    image: postgres:18.7-alpine@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5
    user: postgres
    environment:
      POSTGRES_INITDB_ARGS: "--auth-local=peer --auth-host=scram-sha-256"
    network_mode: none
    cap_drop: [ALL]
    security_opt: [no-new-privileges:true]
    cpus: 0.5
    mem_limit: 256m
    pids_limit: 64
    read_only: true
    volumes:
      - data:/var/lib/postgresql
    tmpfs:
      - /tmp:size=16m,mode=1777
      - /var/run/postgresql:size=4m,uid=70,gid=70,mode=0700
    entrypoint: ["/bin/sh", "-ec"]
    command:
      - |
        umask 077
        password=$$(od -An -N32 -tx1 /dev/urandom | tr -d '[:space:]')
        test "$${#password}" -eq 64
        echo "$$password" > /var/run/postgresql/init-password
        export POSTGRES_PASSWORD_FILE=/var/run/postgresql/init-password
        exec docker-entrypoint.sh postgres -c listen_addresses=
    healthcheck:
      test: ["CMD-SHELL", "grep -qx postgres /proc/1/comm && pg_isready -q -U postgres"]
      interval: 2s
      timeout: 3s
      retries: 30
volumes:
  data:
YAML
}

cleanup() {
  compose down --volumes --timeout 10
}
trap cleanup EXIT
compose up -d --wait --wait-timeout 90
container=$(compose ps -q db)
docker exec "$container" sh -ec '
  test "$(id -u)" -ne 0
  test "$(ls /sys/class/net)" = lo
  test "$(cat /sys/fs/cgroup/cpu.max)" = "50000 100000"
  test "$(cat /sys/fs/cgroup/memory.max)" = 268435456
  test "$(cat /sys/fs/cgroup/pids.max)" = 64
  grep -Eq "^CapEff:[[:space:]]+0+$" /proc/self/status
  grep -Eq "^NoNewPrivs:[[:space:]]+1$" /proc/self/status
  grep -Eq "^Seccomp:[[:space:]]+2$" /proc/self/status
  postgres --version
'
sql() {
  docker exec "$1" psql -XAt -v ON_ERROR_STOP=1 -U postgres -d postgres -c "$2"
}
[[ $(sql "$container" "SELECT count(*) FROM pg_hba_file_rules WHERE auth_method = 'trust' OR error IS NOT NULL") == 0 ]]
sql "$container" 'BEGIN; CREATE TABLE probe (id integer PRIMARY KEY); INSERT INTO probe VALUES (42); COMMIT;'
compose up -d --force-recreate --wait --wait-timeout 90
replacement=$(compose ps -q db)
[[ "$container" != "$replacement" ]]
[[ $(sql "$replacement" 'SELECT id FROM probe') == 42 ]]
cleanup
trap - EXIT
echo 'Verified container limits and PostgreSQL persistence across container replacement. Removed the test service and volume.'
