#!/usr/bin/env bash
# Inspect the three runtime images by immutable local ID, without starting their services.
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
  image=$(python3 -I -B scripts/image_review.py --reference "$service")
  id=$(docker image inspect --format '{{.Id}}' "$image")
  docker image save "$id" > "$tmp/image.tar"
  "$tmp/trivy" image --input "$tmp/image.tar" --offline-scan --skip-db-update --skip-version-check \
    --scanners vuln --pkg-types os --list-all-pkgs --no-progress --format json --output "$out/os-$service.json"
  python3 -I -B scripts/image_review.py "$out" "$service" "$id" | tee -a "$out/os-review.ndjson"
done
curl --proto '=https' --proto-redir '=https' -fsSL --retry 3 --max-time 90 \
  https://secdb.alpinelinux.org/v3.25/main.json -o "$out/alpine-main.json"
evaluator=$(docker image inspect --format '{{.Id}}' ucap-evaluator:1a)
python3 -I -B scripts/alpine_review.py "$out" "$evaluator"
