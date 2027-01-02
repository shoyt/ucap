#!/usr/bin/env bash
# Disposable host measurement only. Do not instrument system Python or runtime images.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
root="$PWD"
out=$(realpath "${UCAP_RESULTS:?}")
suite="${1:?Expected suite}"
[[ $# == 1 && ( "$suite" == system || "$suite" == access ) ]]
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
python3 -m venv "$tmp/venv"
py="$tmp/venv/bin/python"
"$py" -I -B -m pip --isolated --disable-pip-version-check install --no-deps --require-hashes \
  --no-cache-dir -r tests/python-coverage.requirements.txt >&2
site=$("$py" -I -B -c 'import site; print(site.getsitepackages()[0])')
# At site initialization argv[0] is the script path, "-c", or "-".
# Only trusted, file-based Python invocations under this checkout are measured.
printf '%s\n' 'import os, sys; os.environ.get("COVERAGE_PROCESS_START") and os.environ.get("UCAP_PYTHON_COVERAGE_ROOT") and sys.argv and sys.argv[0].endswith(".py") and os.path.realpath(sys.argv[0]).startswith(os.environ["UCAP_PYTHON_COVERAGE_ROOT"] + "/") and __import__("coverage").process_startup()' > "$site/ucap_coverage.pth"
"$py" -I -B tests/python-host-coverage.py
export COVERAGE_FILE="$tmp/.coverage"
# Absolute source path works even when a child changes its current directory.
# Generate configuration without interpreting the checkout path as shell/sed syntax.
"$py" -I -B - "$root" "$tmp/coverage.rc" <<'PYTHON'
import configparser, pathlib, sys
config = configparser.RawConfigParser()
config.read("tests/python.coveragerc")
config["run"].update(source=str(pathlib.Path(sys.argv[1]) / "scripts"), parallel="True",
                     core="pytrace", relative_files="False")
with open(sys.argv[2], "w") as stream:
    config.write(stream)
PYTHON
export COVERAGE_RCFILE="$tmp/coverage.rc"
PATH="$tmp/venv/bin:$PATH" COVERAGE_PROCESS_START="$tmp/coverage.rc" UCAP_PYTHON_COVERAGE_ROOT="$root" \
  UCAP_RUNTIME_COVERAGE=1 "$py" -I -B tests/shell_coverage.py "$out/shell-coverage-$suite.json" "$suite"
# The temporary SQLite coverage files contain no retained runtime values.
# Bound their aggregate size before combining, and never retain those databases.
"$py" -I -B - "$tmp" <<'PY'
import pathlib, sys
parts = list(pathlib.Path(sys.argv[1]).glob(".coverage.*"))
if not parts or len(parts) > 3000 or sum(p.stat().st_size for p in parts) > 256 * 1024 * 1024:
    sys.exit("Invalid Python process coverage collection")
PY
"$py" -I -B -m coverage combine >&2
"$py" -I -B -m coverage json -o "$tmp/report.json" >&2
cp "$tmp/report.json" "$out/python-host-coverage-$suite-raw.json"
