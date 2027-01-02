#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  python3 -I -B tests/sdk-native-coverage.py "${UCAP_RESULTS:?}/sdk-native-coverage.json"
else
  node sdk/javascript/build.mjs
  node --test --test-isolation=none sdk/javascript/test.mjs
fi
work=$(mktemp -d)
export npm_config_cache="$work/cache"
trap 'rm -rf -- "$work"' EXIT
npm pack ./sdk/javascript --ignore-scripts --pack-destination "$work" --silent
cp sdk/javascript/contract.mts "$work"
echo '{"private":true,"type":"module"}' > "$work/package.json"
npm install --prefix "$work" --offline --ignore-scripts --no-audit --no-fund --no-save "$work"/ucap-client-*.tgz
node_modules/.bin/tsc --ignoreConfig --noEmit --strict --module nodenext --target es2023 --types node "$work/contract.mts"
(cd "$work" && node --input-type=module -e 'import {Ucap} from "@ucap/client"; if(typeof Ucap.login!=="function")process.exit(1)')
echo 'PASS generated transport declarations and clean offline package installation'
