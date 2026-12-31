#!/usr/bin/env bash
# Validate the tracked snapshot offline after obtaining the checksum-pinned scanner.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
out=$(realpath "${UCAP_RESULTS:?}")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/tree"
git archive HEAD | tar -x -C "$tmp/tree"
bundle=gitleaks_8.30.1_linux_x64.tar.gz
curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 3 --max-time 90 \
  "https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/$bundle" -o "$tmp/$bundle"
echo "551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb  $tmp/$bundle" | sha256sum -c -
tar -xzf "$tmp/$bundle" -C "$tmp" gitleaks
status=0
"$tmp/gitleaks" dir "$tmp/tree" --exit-code 17 --redact=100 --no-banner --report-format json \
  --report-path "$tmp/findings.json" 2>"$tmp/log" || status=$?
python3 -I -B - "$tmp" "$status" > "$out/secret-scan.json" <<'PY'
import hashlib, json, sys
from pathlib import Path
tmp = Path(sys.argv[1])
if sys.argv[2] not in ("0", "17"):
    raise SystemExit("Gitleaks scan could not finish")
rows = json.loads((tmp/"findings.json").read_text())
if bool(rows) != (sys.argv[2] == "17"):
    raise SystemExit("Inconsistent Gitleaks exit code")
reviewed = "docs/assurance/1c/proof/verification.json"
file = tmp/"tree"/reviewed
# The single false positive is a verified file digest in the original 1c index.
for item in rows:
    if not (item["RuleID"] == "generic-api-key" and Path(item["File"]) == file
            and item["StartLine"] == item["EndLine"] == 23
            and hashlib.sha256(file.read_bytes()).hexdigest() ==
            "f484f8634084ffd82de0b4479093d13f93c6f0df47defc89a395b9d2ea6e1bf7"):
        raise SystemExit("Unreviewed secret scan finding. Inspect a redacted scan locally.")
print(json.dumps(dict(scanner="Gitleaks 8.30.1", scope="tracked HEAD snapshot",
                      reviewedDigestMatches=len(rows), unreviewed=0)))
PY
(cd "$tmp/tree" && npm sbom --offline --package-lock-only --sbom-format cyclonedx > "$out/sbom.json")
python3 -I -B - "$out/sbom.json" <<'PY'
import json, sys
bom = json.load(open(sys.argv[1]))
if bom["bomFormat"] != "CycloneDX" or not bom["components"]:
    raise SystemExit("Missing component inventory")
print("PASS tracked source scan and CycloneDX inventory", len(bom["components"]), "components")
PY
