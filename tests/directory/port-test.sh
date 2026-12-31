#!/usr/bin/env bash
set -euo pipefail
source tests/directory/api.sh
# Simulate one bind race, persistent collisions and an unrelated startup error.
attempts=$(mktemp)
trap 'rm -f -- "$attempts"' EXIT
dc(){
  if [[ $1 == port ]]; then echo "127.0.0.1:$UCAP_PORT"; return 0; fi
  echo "$UCAP_PORT" >> "$attempts"
  if [[ $mode == unhealthy ]]; then echo 'service unhealthy'; return 1; fi
  if [[ $mode == race && $(wc -l < "$attempts") == 2 ]]; then return 0; fi
  echo "listen tcp4 127.0.0.1:$UCAP_PORT: bind: address already in use"
  return 1
}
mode=race
directory_api
[[ $(wc -l < "$attempts") == 2 && $base == "http://127.0.0.1:$UCAP_PORT/v1" ]]
for mode in collision unhealthy; do
  : > "$attempts"
  if directory_api 2>/dev/null; then exit 1; fi
  if [[ $mode == collision ]]; then expected=3; else expected=1; fi
  [[ $(wc -l < "$attempts") == "$expected" ]]
done
echo 'PASS directory port race recovery, bounded retries and unrelated failure propagation'
