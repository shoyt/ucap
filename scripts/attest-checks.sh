#!/usr/bin/env bash
# Disposable CI signature rehearsal. This public key carries no release authority.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
python3 -I -B tests/release_review.py
bash scripts/check-images.sh
out=$(realpath "${UCAP_RESULTS:?}")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
python3 -I -B - "$out" <<'PY'
import hashlib, json, subprocess, sys
from pathlib import Path
sys.path.insert(0, str(Path("scripts").resolve()))
from alpine_review import vendor_summary
from image_review import IMAGES, image_record, release_summary
folder = Path(sys.argv[1])
def run(*cmd):
    return subprocess.check_output(cmd,text=True).strip()
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
images = {}
for service, name in IMAGES.items():
    image, = json.loads(run("docker","image","inspect",name))
    images[name] = image_record(service, image)
ucap = json.loads((folder/"ucap.json").read_text())
if ucap["evidence"]["manifest"]["imageId"] != images["ucap-evaluator:1a"]["id"]:
    raise SystemExit("Unexpected evaluator image in self-check")
revision = run("git","rev-parse","HEAD")
if json.loads((folder/"verification.json").read_text())["revision"] != revision:
    raise SystemExit("Unexpected verification revision")
files = ["verification.json","sbom.json","queue.json","secret-scan.json","vitest.json"]
files.extend(["alpine-main.json", "alpine-comparisons.json", "os-api.json","os-db.json","os-evaluator.json","os-review.ndjson","scanner.txt"])
(folder/"release-review.md").write_text(release_summary(folder, images) + vendor_summary(folder) + "\n")
files.append("release-review.md")
manifest = dict(scope="Synthetic CI rehearsal only",revision=revision, images=images,
                tree=run("git","rev-parse","HEAD^{tree}"),lockfile=digest(Path("package-lock.json")),
                materials={name:digest(folder/name) for name in files})
(folder/"provenance.json").write_text(json.dumps(manifest,indent=2)+"\n")
PY
openssl genpkey -algorithm Ed25519 -out "$tmp/ephemeral"
openssl pkey -in "$tmp/ephemeral" -pubout -out "$out/rehearsal.pub"
openssl pkeyutl -sign -rawin -inkey "$tmp/ephemeral" -in "$out/provenance.json" -out "$out/provenance.sig"
verify() {
  openssl pkeyutl -verify -rawin -pubin -inkey "$out/rehearsal.pub" -sigfile "$out/provenance.sig" -in "$1"
}
verify "$out/provenance.json"
cp "$out/provenance.json" "$tmp/changed"
echo changed >> "$tmp/changed"
if verify "$tmp/changed" >/dev/null 2>&1; then echo 'FAIL accepted altered provenance'; exit 1; fi
echo 'PASS image users and scope, disposable signature, altered manifest rejection'
python3 -I -B scripts/verify-provenance.py "$out"
python3 -I -B tests/readiness.py "$out"
UCAP_RESULTS="$out" bash scripts/check-lifecycle-coverage.sh
openssl pkeyutl -sign -rawin -inkey "$tmp/ephemeral" -in "$out/lifecycle-provenance.json" \
  -out "$out/lifecycle-provenance.sig"
python3 -I -B scripts/verify-lifecycle.py "$out"
if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then
  cat "$out/release-review.md" >> "$GITHUB_STEP_SUMMARY"
fi
