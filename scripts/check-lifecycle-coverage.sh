#!/usr/bin/env bash
# Measure actual verifier replay against a disposable copy of the exact signed
# synthetic results. Do not rewrite or expand the primary signed inventory.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
out=$(realpath "${UCAP_RESULTS:?}")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/copy"
python3 -I -B - "$out" "$tmp/copy" "$tmp/input-digests.json" <<'PYTHON'
import hashlib
import json
from pathlib import Path
import re
import shutil
import sys

source, dest, manifest = map(Path, sys.argv[1:])
def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

verification = json.loads((source / "verification.json").read_text())
provenance = json.loads((source / "provenance.json").read_text())
names = set(verification["sha256"]) | set(provenance["materials"]) | {
    "provenance.json", "provenance.sig", "rehearsal.pub"}
if not 0 < len(names) <= 256:
    sys.exit("Invalid lifecycle input inventory")
total = 0
digests = {}
for name in sorted(names):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}", name):
        sys.exit("Invalid lifecycle input name")
    path = source / name
    if not path.is_file() or path.is_symlink():
        sys.exit("Missing or linked lifecycle input")
    total += path.stat().st_size
    if total > 256 * 1024 * 1024:
        sys.exit("Lifecycle replay input size bound exceeded")
    value = digest(path)
    for mapping in (verification["sha256"], provenance["materials"]):
        if name in mapping and mapping[name] != value:
            sys.exit("Lifecycle replay input digest mismatch")
    shutil.copyfile(path, dest / name)
    if digest(dest / name) != value:
        sys.exit("Lifecycle replay copy changed")
    digests[name] = value
manifest.write_text(json.dumps(digests, sort_keys=True))
PYTHON
python3 -m venv "$tmp/venv"
py="$tmp/venv/bin/python"
"$py" -I -B -m pip --isolated --disable-pip-version-check install --no-deps --require-hashes \
  --no-cache-dir -r tests/python-coverage.requirements.txt >&2
export COVERAGE_FILE="$tmp/.coverage"
export COVERAGE_RCFILE="$PWD/tests/python.coveragerc"
echo 'Replaying actual primary verifiers in a measured disposable copy'
"$py" -I -B -m coverage run --parallel-mode scripts/verify_results.py "$tmp/copy"
"$py" -I -B -m coverage run --parallel-mode scripts/verify-1c.py "$tmp/copy"
"$py" -I -B -m coverage run --parallel-mode scripts/verify-provenance.py "$tmp/copy"
# Replay the actual image and Alpine package comparison entry points against
# the exact local image IDs and signed offline scanner/feed evidence. No scan,
# registry pull, advisory download or deployed service is needed here.
[[ $(docker context show) == rootless ]]
: > "$tmp/replayed-os.ndjson"
image_id_for() {
  "$py" -I -B - "$tmp/copy/provenance.json" "$1" <<'PY'
import json
from pathlib import Path
import re
import sys
image = json.loads(Path(sys.argv[1]).read_text())["images"][sys.argv[2]]["id"]
if not re.fullmatch(r"sha256:[0-9a-f]{64}", image):
    sys.exit("Invalid signed runtime image identity")
print(image)
PY
}
for service in api db evaluator; do
  tag=$("$py" -I -B -m coverage run --parallel-mode scripts/image_review.py --reference "$service")
  image_id=$(image_id_for "$tag")
  "$py" -I -B -m coverage run --parallel-mode scripts/image_review.py "$tmp/copy" "$service" "$image_id" \
    >> "$tmp/replayed-os.ndjson"
done
cmp "$tmp/replayed-os.ndjson" "$tmp/copy/os-review.ndjson"
evaluator=$(image_id_for ucap-evaluator:1a)
"$py" -I -B -m coverage run --parallel-mode scripts/alpine_review.py "$tmp/copy" "$evaluator"
cmp "$out/alpine-comparisons.json" "$tmp/copy/alpine-comparisons.json"
echo 'PASS exact signed image layer and offline Alpine vendor comparison replay'
# The complete input inventory must be unchanged in both locations, including
# the re-generated verification index. Do not report a replay of edited inputs.
"$py" -I -B - "$out" "$tmp/copy" "$tmp/input-digests.json" <<'PYTHON'
import hashlib
import json
from pathlib import Path
import sys
source, dest, manifest = map(Path, sys.argv[1:])
def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()
names = json.loads(manifest.read_text())
if {path.name for path in dest.iterdir()} != set(names):
    sys.exit("Unexpected lifecycle replay output")
for name, value in names.items():
    if any(not (root / name).is_file() or (root / name).is_symlink()
           or digest(root / name) != value for root in (source, dest)):
        sys.exit("Verification lifecycle changed a signed input")
PYTHON
"$py" -I -B -m coverage combine >&2
"$py" -I -B -m coverage json -o "$tmp/lifecycle.json" >&2
cp "$tmp/lifecycle.json" "$out/python-verification-lifecycle-raw.json"
"$py" -I -B scripts/python_coverage_inventory.py "$out/python-coverage-raw.json" \
  "$out/python-host-coverage-system-raw.json" "$out/python-host-coverage-access-raw.json" \
  "$out/python-verification-lifecycle-raw.json" > "$out/python-coverage-lifecycle-union.json"
# The added files are outside the primary index; a second signed manifest binds
# the new raw report and union to the complete unchanged primary proof.
"$py" -I -B - "$out" <<'PYTHON'
import hashlib
import json
from pathlib import Path
import subprocess
import sys
folder = Path(sys.argv[1])
def digest(name):
    with (folder / name).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()
def git(ref):
    return subprocess.check_output(["git", "rev-parse", ref], text=True).strip()
manifest = {"scope": "Synthetic verification lifecycle coverage rehearsal only", "qualifies": False,
            "revision": git("HEAD"), "tree": git("HEAD^{tree}"),
            "primary": {name: digest(name) for name in
                        ("provenance.json", "provenance.sig", "verification.json", "rehearsal.pub")},
            "materials": {name: digest(name) for name in
                          ("python-verification-lifecycle-raw.json", "python-coverage-lifecycle-union.json")},
            "replay": {"primaryInputsUnchanged": True, "verificationIndexIdentical": True,
                       "primarySignatureVerified": True, "oneCVerified": True,
                       "imageInspectionsIdentical": True, "vendorComparisonIdentical": True}}
(folder / "lifecycle-provenance.json").write_text(json.dumps(manifest, sort_keys=True) + "\n")
PYTHON
