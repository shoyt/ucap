#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
python3 -I -B scripts/check-host.py
python3 -I -B scripts/prepare-project.py --check
bash scripts/build.sh
python3 -I -B scripts/prepare-project.py --prepare
docker compose up -d --wait db
docker compose exec -T db bash /migrations/migrate.sh
docker compose up -d --no-deps --wait --wait-timeout 90 worker api
