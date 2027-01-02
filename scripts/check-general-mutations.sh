#!/usr/bin/env bash
# Test-only inventory and fixed synthetic unit suites; no real target execution.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
out=${UCAP_RESULTS:?}
node tests/general-mutation-process-check.mjs
node tests/general-mutation-inventory.mjs "$out/coverage-vitest-inventory.json" > "$out/general-mutation-inventory.json"
node tests/run-general-mutations.mjs "$out/general-mutation-inventory.json" "$out/general-mutation-results.json"
python3 -I -B - "$out" <<'PY'
from pathlib import Path
import sys
sys.path.insert(0, str(Path.cwd() / "scripts"))
from verify_results import check_general_mutations
check_general_mutations(Path(sys.argv[1]))
PY
