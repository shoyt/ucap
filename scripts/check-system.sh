#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export UCAP_RESULTS=${UCAP_RESULTS:-.local/results}
mkdir -p "$UCAP_RESULTS"
bash scripts/check-local-env.sh | tee "$UCAP_RESULTS/host.txt"
bash scripts/check-sdk.sh | tee "$UCAP_RESULTS/sdk.txt"
bash scripts/build.sh
python3 -I -B tests/isolation_runtime.py 2>&1 | tee "$UCAP_RESULTS/runtime.txt"
python3 -I -B tests/isolation.py -v 2>&1 | tee "$UCAP_RESULTS/launcher.txt"
python3 -I -B tests/isolation_docker.py | tee "$UCAP_RESULTS/isolation.ndjson"
bash scripts/check-evidence.sh
bash tests/system.sh | tee "$UCAP_RESULTS/system.txt"
docker build -t ucap-test-directory:1b tests/directory
bash tests/directory/port-test.sh
bash tests/directory/test.sh | tee "$UCAP_RESULTS/directory.txt"
bash tests/access.sh | tee "$UCAP_RESULTS/access.txt"
python3 -I -B scripts/verify_results.py "$UCAP_RESULTS"
