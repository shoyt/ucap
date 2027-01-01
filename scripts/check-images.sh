#!/usr/bin/env bash
# Inspect the three runtime images by immutable local ID, without starting them.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(docker context show) == rootless ]]
umask 077
out=$(realpath "${UCAP_RESULTS:?}")
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
bundle=trivy_0.77.0_Linux-64bit.tar.gz
curl --proto '=https' --proto-redir '=https' --fail --silent --show-error --location --retry 3 --max-time 120 \
  "https://github.com/aquasecurity/trivy/releases/download/v0.77.0/$bundle" -o "$tmp/$bundle"
echo "c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6  $tmp/$bundle" | sha256sum -c -
tar -xzf "$tmp/$bundle" -C "$tmp" trivy
export TRIVY_CACHE_DIR="$tmp/cache" TRIVY_DISABLE_TELEMETRY=true
"$tmp/trivy" image --no-progress --download-db-only
"$tmp/trivy" --version | tee "$out/scanner.txt"
: > "$out/os-review.ndjson"
for service in api db evaluator; do
  case $service in
    api) image=ucap-local:1a ;;
    db) image=postgres:18.7@sha256:6ffe8a1f493d046f17c6ba72238347d9b9c63bf90d1dd385ecee394942eaf8bc ;;
    evaluator) image=ucap-evaluator:1a ;;
  esac
  id=$(docker image inspect --format '{{.Id}}' "$image")
  docker image save "$id" > "$tmp/image.tar"
  "$tmp/trivy" image --input "$tmp/image.tar" --offline-scan --skip-db-update --skip-version-check \
    --scanners vuln --pkg-types os --no-progress --format json --output "$out/os-$service.json"
  python3 -I -B scripts/image-review.py "$out" "$service" "$id" | tee -a "$out/os-review.ndjson"
done
