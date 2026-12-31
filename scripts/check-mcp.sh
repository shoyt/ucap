#!/usr/bin/env bash
# Owner-approved disposable target only. No external URL, network or host mount.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(id -u) != 0 && $(docker context show) == rootless ]]
python3 -I -B tests/isolation_runtime.py
name="ucap-mcp-$(cat /proc/sys/kernel/random/uuid)"
image=$(docker build --network none --quiet tests/mcp)
[[ $image =~ ^sha256:[a-f0-9]{64}$ ]]
trap 'docker container rm -f "$name" >/dev/null 2>&1 || true' EXIT
docker run --rm --name "$name" --network none --read-only --cap-drop ALL --ipc none \
  --security-opt no-new-privileges --pull never --log-driver none --user 65532:65532 \
  --cpus 0.5 --memory 256m --memory-swap 256m --pids-limit 64 --ulimit nofile=128:128 \
  --ulimit core=0:0 "$image" > "${UCAP_RESULTS:?}/mcp.json"
python3 -I -B - "$UCAP_RESULTS/mcp.json" "$image" <<'PY'
import hashlib, json, pathlib, sys
file = pathlib.Path(sys.argv[1])
data = json.loads(file.read_text())
assert data["passed"] is True and len(data["rows"]) == 7
assert data["targetSha256"] == hashlib.sha256(pathlib.Path("tests/mcp/server.mjs").read_bytes()).hexdigest()
data["image"] = sys.argv[2]
file.write_text(json.dumps(data, indent=2)+"\n")
print("PASS isolated MCP handshake, tool visibility, read, invalid Origin denial, forbidden reset and unchanged state")
PY
