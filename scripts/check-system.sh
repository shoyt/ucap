#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
export UCAP_RESULTS=${UCAP_RESULTS:-.local/results}
mkdir -p "$UCAP_RESULTS"
python3 -I -B tests/review-manifest.py
python3 -I -B tests/review-coverage.py
python3 -I -B tests/git-source.py 2>&1 | tee "$UCAP_RESULTS/git-source.txt"
python3 -I -B tests/git-pack.py 2>&1 | tee "$UCAP_RESULTS/git-pack.txt"
python3 -I -B tests/git-https.py 2>&1 | tee "$UCAP_RESULTS/git-https.txt"
python3 -I -B tests/recovery-inventory.py
python3 -I -B tests/recover-host.py
python3 -I -B tests/ci-proof.py 2>&1 | tee "$UCAP_RESULTS/ci-proof.txt"
python3 -I -B scripts/review-manifest.py "$(git rev-parse HEAD)" > "$UCAP_RESULTS/review-manifest.json"
python3 -I -B tests/host.py
python3 -I -B tests/cli.py
python3 -I -B - < scripts/check-host.py | tee "$UCAP_RESULTS/host.txt"
bash scripts/check-local-env.sh | tee -a "$UCAP_RESULTS/host.txt"
npm run build
npm run build -w @ucap/web
# Hosted CI generates this inventory with its disposable PostgreSQL tests.
# A standalone local verification creates a fresh unit baseline if absent.
if [[ ! -s "$UCAP_RESULTS/coverage-vitest/coverage-final.json" || ! -s "$UCAP_RESULTS/coverage-vitest-inventory.json" ]]; then
  node_modules/.bin/vitest run --config vitest.coverage.config.ts --coverage --coverage.reportsDirectory="$UCAP_RESULTS/coverage-vitest"
  python3 -I -B scripts/coverage_inventory.py "$UCAP_RESULTS/coverage-vitest/coverage-summary.json" > "$UCAP_RESULTS/coverage-vitest-inventory.json"
fi
node tests/decision-inventory-check.mjs
python3 -I -B tests/decision-inventory-proof.py
node tests/decision-inventory.mjs "$UCAP_RESULTS/coverage-vitest-inventory.json" > "$UCAP_RESULTS/decision-inventory.json"
# Fail early on alternate compile incompatibility before the longer disposable suites.
if [[ ! -s "$UCAP_RESULTS/decision-service-manifest.json" || ! -s "$UCAP_RESULTS/decision-service-override.json" || ! -s "$UCAP_RESULTS/decision-service-code.json" ]]; then
  node tests/service-decision-build.mjs "$UCAP_RESULTS/decision-inventory.json" \
    "$UCAP_RESULTS/decision-service-manifest.json" "$UCAP_RESULTS/decision-service-override.json" \
    "$UCAP_RESULTS/decision-service-code.json"
fi
# Separate diagnostic browser bundle; the production-bundle tests remain mandatory.
# No application image or served checkout is modified.
probe_dir=$(mktemp -d)
trap 'rm -rf -- "$probe_dir"' EXIT
export UCAP_DECISION_BROWSER_DIR="$probe_dir/browser"
node apps/web/decision-build.mjs "$UCAP_RESULTS/decision-inventory.json" \
  "$UCAP_DECISION_BROWSER_DIR" "$UCAP_RESULTS/decision-browser-build.json"
tar --sort=name --mtime=@0 --owner=0 --group=0 --numeric-owner \
  -C "$UCAP_DECISION_BROWSER_DIR" -cf "$UCAP_RESULTS/decision-browser-build.tar" index.html assets
node tests/browser-coverage-check.mjs
python3 -I -B tests/browser-coverage-proof.py
python3 -I -B tests/runtime-coverage.py
python3 -I -B tests/worker-child-coverage-proof.py
python3 -I -B tests/evaluator-coverage-proof.py
python3 -I -B tests/directory-coverage-proof.py
python3 -I -B tests/evidence-db-coverage-proof.py
python3 -I -B tests/guidance-coverage-proof.py
python3 -I -B tests/oneoff-coverage-proof.py
python3 -I -B tests/provision-coverage-proof.py
python3 -I -B tests/prepare-project.py
python3 -I -B tests/identity-race-proof.py
python3 -I -B tests/worker-completion-proof.py
python3 -I -B tests/rotation-retry-proof.py
python3 -I -B tests/governance-retry-proof.py
python3 -I -B tests/approval-retry-proof.py
python3 -I -B tests/asset-retry-proof.py
python3 -I -B tests/source-pressure-proof.py
UCAP_RUNTIME_COVERAGE=1 bash scripts/check-sdk.sh | tee "$UCAP_RESULTS/sdk.txt"
bash scripts/check-python-host-coverage.sh system | tee "$UCAP_RESULTS/system.txt"
bash scripts/check-mcp.sh
bash scripts/check-evidence.sh
if [[ -s "$UCAP_RESULTS/coverage-vitest-inventory.json" ]]; then
  python3 -I -B - "$UCAP_RESULTS" <<'PY'
import sys
from pathlib import Path
sys.path.insert(0, str(Path.cwd() / "scripts"))
from verify_results import check_evidence_db_coverage
check_evidence_db_coverage(Path(sys.argv[1]))
PY
fi
docker build -t ucap-test-directory:1b tests/directory
bash tests/directory/port-test.sh
UCAP_RUNTIME_COVERAGE=1 bash tests/directory/test.sh | tee "$UCAP_RESULTS/directory.txt"
bash scripts/check-python-host-coverage.sh access | tee "$UCAP_RESULTS/access.txt"
COMPOSE_PROGRESS=quiet python3 -I -B tests/throughput.py > "$UCAP_RESULTS/throughput.json"
# Exercise the direct service probe only after the ordinary production-image suites.
python3 -I -B tests/service-decision.py "$UCAP_RESULTS"

python3 -I -B tests/decision-trace-proof.py
python3 -I -B tests/browser-decision-proof.py
python3 -I -B tests/service-decision-proof.py
python3 -I -B tests/publisher-source-verifiers.py
if [[ ! -s "$UCAP_RESULTS/decision-trace.json" ]]; then
  bash scripts/check-decision-trace.sh
fi
node tests/general-mutation-inventory-check.mjs
python3 -I -B tests/general-mutation-proof.py
if [[ ! -s "$UCAP_RESULTS/general-mutation-results.json" ]]; then
  bash scripts/check-general-mutations.sh
fi
if [[ ! -s "$UCAP_RESULTS/python-coverage-raw.json" || ! -s "$UCAP_RESULTS/python-coverage-inventory.json" ]]; then
  bash scripts/check-python-coverage.sh
fi
python3 -I -B scripts/python_coverage_inventory.py "$UCAP_RESULTS/python-coverage-raw.json" \
  "$UCAP_RESULTS/python-host-coverage-system-raw.json" "$UCAP_RESULTS/python-host-coverage-access-raw.json" \
  > "$UCAP_RESULTS/python-coverage-combined.json"
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-claim.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-claim.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-heartbeat.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-heartbeat.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-health.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-health.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-resident.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-resident.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-core-pool.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-core-pool.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-sdk-quickstart.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-sdk-quickstart.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-http-boundary.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-http-boundary.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-rotation.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-rotation.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-runner-status.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-runner-status.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-directory-adapter.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-directory-adapter.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-finish.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-finish.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-worker-dispatch.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-worker-dispatch.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-evidence-store.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-evidence-store.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-sdk-client.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-sdk-client.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-authenticator-adapter.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-authenticator-adapter.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-resources-adapter.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-resources-adapter.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-access-adapter.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-access-adapter.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-config-parser.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-config-parser.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-web-client.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-web-client.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-evidence-files.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-evidence-files.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-ci-event.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-ci-event.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-evidence-envelope.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-evidence-envelope.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-request.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-request.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-guidance.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-guidance.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-profile.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-profile.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-credential.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-credential.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-credential-input.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-credential-input.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-recover-host.json" ]]; then
  python3 -I -B tests/recovery-host-mutations.py "$UCAP_RESULTS/critical-mutations-recover-host.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-provision.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-provision.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-project-guard.json" ]]; then
  python3 -I -B tests/prepare-project-mutations.py "$UCAP_RESULTS/critical-mutations-project-guard.json"
fi
if [[ ! -s "$UCAP_RESULTS/critical-mutations-source-admission.json" ]]; then
  node tests/evidence-file-mutations.mjs "$UCAP_RESULTS/critical-mutations-source-admission.json"
fi
python3 -I -B tests/evidence-file-mutation-proof.py
node tests/runtime-source-check.mjs
node tests/browser-source-check.mjs
python3 -I -B tests/coverage-lines.py
python3 -I -B tests/canonical-coverage-proof.py
python3 -I -B tests/sdk-coverage-proof.py
node tests/merge-runtime-coverage.mjs "$UCAP_RESULTS"
# The provenance verifier permits only exact top-level artifact names.
cp "$UCAP_RESULTS/coverage-vitest/coverage-final.json" "$UCAP_RESULTS/coverage-vitest-raw.json"
python3 -I -B scripts/verify_results.py "$UCAP_RESULTS"
python3 -I -B scripts/verify-1c.py "$UCAP_RESULTS"
python3 -I -B tests/proof.py
python3 -I -B tests/reassess.py
