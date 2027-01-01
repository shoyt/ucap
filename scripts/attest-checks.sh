#!/usr/bin/env bash
# Disposable CI signature rehearsal. This public key carries no release authority.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
bash scripts/check-images.sh
out=$(realpath "${UCAP_RESULTS:?}")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
python3 -I -B - "$out" <<'PY'
import hashlib, json, subprocess, sys
from pathlib import Path
folder = Path(sys.argv[1])
def run(*cmd):
    return subprocess.check_output(cmd,text=True).strip()
def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
images = {}
for name, uid in (("ucap-local:1a", "1000"), ("ucap-evaluator:1a", "65532:65532")):
    image, = json.loads(run("docker","image","inspect",name))
    config = image["Config"]
    if config["User"] != uid or config.get("Volumes"):
        raise SystemExit("Unexpected image user or volumes")
    images[name] = {"id":image["Id"],"user":uid,"architecture":image["Architecture"]}
ucap = json.loads((folder/"ucap.json").read_text())
if ucap["evidence"]["manifest"]["imageId"] != images["ucap-evaluator:1a"]["id"]:
    raise SystemExit("Unexpected evaluator image in self-check")
revision = run("git","rev-parse","HEAD")
if json.loads((folder/"verification.json").read_text())["revision"] != revision:
    raise SystemExit("Unexpected verification revision")
files = ["verification.json","sbom.json","queue.json","secret-scan.json","vitest.json"]
files.extend(["os-api.json","os-db.json","os-evaluator.json","os-review.ndjson","scanner.txt"])
reviews = [json.loads(line) for line in (folder/"os-review.ndjson").read_text().splitlines()]
if [row["service"] for row in reviews] != ["api","db","evaluator"]:
    raise SystemExit("Incomplete image inventory")
if (reviews[0]["dockerId"] != images["ucap-local:1a"]["id"] or
        reviews[2]["dockerId"] != images["ucap-evaluator:1a"]["id"]):
    raise SystemExit("Image changed during review")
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
