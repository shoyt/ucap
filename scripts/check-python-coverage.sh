#!/usr/bin/env bash
# Test-only Python source baseline. No coverage dependency in deployed images.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
out=$(realpath "${UCAP_RESULTS:?}")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
python3 -m venv "$tmp/venv"
py="$tmp/venv/bin/python"
"$py" -I -B -m pip --isolated --disable-pip-version-check install --no-deps --require-hashes \
  --no-cache-dir -r tests/python-coverage.requirements.txt
export COVERAGE_FILE="$tmp/.coverage"
export COVERAGE_RCFILE="$PWD/tests/python.coveragerc"
# Explicit trusted, independently runnable tests. This does not capture
# spawned interpreters, the real deployment, or shell/evaluator execution.
for suite in coverage_inventory host cli isolation git-source git-pack git-https \
  recovery-inventory recover-host prepare-project review-manifest review-coverage reassess release_review proof ci-proof \
  coverage-lines browser-coverage-proof sdk-coverage-proof python-coverage-inventory \
  shell-coverage-proof evidence-file-mutation-proof canonical-coverage-proof worker-child-coverage-proof evaluator-coverage-proof directory-coverage-proof evidence-db-coverage-proof guidance-coverage-proof oneoff-coverage-proof provision-coverage-proof \
  identity-race-proof source-pressure-proof decision-inventory-proof decision-trace-proof browser-decision-proof service-decision-proof lifecycle-proof publisher-source-verifiers general-mutation-proof; do
  "$py" -I -B -m coverage run --parallel-mode "tests/$suite.py"
done
"$py" -I -B -m coverage combine
"$py" -I -B -m coverage json -o "$tmp/report.json"
python3 -I -B scripts/python_coverage_inventory.py "$tmp/report.json" > "$out/python-coverage-inventory.json"
cp "$tmp/report.json" "$out/python-coverage-raw.json"
