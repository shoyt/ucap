#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -I -B scripts/check-host.py
bash scripts/build.sh
docker compose up -d --wait db
docker compose exec -T db bash /migrations/migrate.sh
docker compose up -d --no-deps --wait --wait-timeout 90 worker api
