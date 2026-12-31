#!/usr/bin/env bash
# Read-only host checks. Never print Compose environment, tokens or response bodies.
set -euo pipefail
cd "$(dirname "$0")/.."
services=$(docker compose ps --services --status running)
failed=0
for service in db worker api; do
  if grep -Fxq "$service" <<<"$services"; then
    echo "$service running"
  else
    echo "$service unavailable"
    failed=1
  fi
done
if ! endpoint=$(docker compose port api 3000 2>/dev/null) ||
   [[ ! $endpoint =~ ^127\.0\.0\.1:[1-9][0-9]{0,4}$ ]]; then
  echo 'No loopback API binding found'
  exit 1
fi
for check in health ready; do
  if curl -q --noproxy '*' --silent --fail --max-time 5 --max-filesize 4096 "http://$endpoint/v1/$check" |
    python3 -I -B -c 'import json,sys
try:
    ok = json.load(sys.stdin) == {"status":"ok"}
except ValueError:
    ok = False
sys.exit(0 if ok else 1)'; then
    echo "$check ok"
  else
    echo "$check unavailable"
    failed=1
  fi
done
exit "$failed"
