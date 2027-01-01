#!/usr/bin/env bash
set -euo pipefail
source tests/directory/api.sh
# Simulate one bind race, persistent collisions and an unrelated startup error.
attempts=$(mktemp)
trap 'rm -f -- "$attempts"' EXIT
dc(){
  if [[ $1 == port ]]; then
    if [[ $mode == wrong ]]; then echo "0.0.0.0:$UCAP_PORT"; else echo "127.0.0.1:$UCAP_PORT"; fi
    return 0
  fi
  if [[ $mode == wrong ]]; then echo "$UCAP_PORT" >> "$attempts"; return 0; fi
  echo "$UCAP_PORT" >> "$attempts"
  if [[ $mode == unhealthy ]]; then echo 'service unhealthy'; return 1; fi
  if [[ $mode == race && $(wc -l < "$attempts") == 2 ]]; then return 0; fi
  echo "listen tcp4 127.0.0.1:$UCAP_PORT: bind: address already in use"
  return 1
}
dest() { dc "$@"; }
mode=race
test_api dest
[[ $(wc -l < "$attempts") == 2 && $base == "http://127.0.0.1:$UCAP_PORT/v1" ]]
for mode in collision unhealthy wrong; do
  : > "$attempts"
  if test_api dc 2>/dev/null; then exit 1; fi
  if [[ $mode == collision ]]; then expected=3; else expected=1; fi
  [[ $(wc -l < "$attempts") == "$expected" ]]
done
echo 'PASS restore and directory port race recovery, bounded retries, binding checks and unrelated failures'
