#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export UCAP_RESULTS=${UCAP_RESULTS:-.local/results}
mkdir -p "$UCAP_RESULTS"
python3 -I -B tests/host.py
bash scripts/check-local-env.sh | tee "$UCAP_RESULTS/host.txt"
python3 -I -B - < scripts/check-host.py | tee -a "$UCAP_RESULTS/host.txt"
bash scripts/check-sdk.sh | tee "$UCAP_RESULTS/sdk.txt"
bash tests/system.sh | tee "$UCAP_RESULTS/system.txt"
bash scripts/check-mcp.sh
bash scripts/check-evidence.sh
docker build -t ucap-test-directory:1b tests/directory
bash tests/directory/port-test.sh
bash tests/directory/test.sh | tee "$UCAP_RESULTS/directory.txt"
bash tests/access.sh | tee "$UCAP_RESULTS/access.txt"
COMPOSE_PROGRESS=quiet python3 -I -B tests/throughput.py > "$UCAP_RESULTS/throughput.json"
python3 -I -B scripts/verify_results.py "$UCAP_RESULTS"
python3 -I -B scripts/verify-1c.py "$UCAP_RESULTS"
python3 -I -B tests/proof.py
python3 -I -B tests/reassess.py
