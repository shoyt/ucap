#!/usr/bin/env bash
# No probe-instrumented build is used by the actual application or deployed.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
out=${UCAP_RESULTS:?}
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/traces"
env -u UCAP_JOB_DB_TEST -u UCAP_QUEUE_METRICS \
  UCAP_DECISION_INVENTORY="$(realpath "$out/decision-inventory.json")" \
  UCAP_DECISION_TRACES="$tmp/traces" \
  node_modules/.bin/vitest run --config vitest.decision.config.mjs \
    --reporter=default --reporter=json --outputFile.json="$tmp/vitest.json"
node tests/decision-trace.mjs "$out/decision-inventory.json" \
  "$tmp/traces" "$tmp/vitest.json" > "$out/decision-trace.json"
