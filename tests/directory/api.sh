# RootlessKit publishes from a different port namespace than the Docker daemon.
# Ask the host kernel for a port and retry only if the bind races another listener.
test_api() {
  local compose=$1 attempt output
  [[ $compose == dc || $compose == dest ]] || return 1
  for attempt in 1 2 3; do
    UCAP_PORT=$(python3 -I -B -c 'import socket
with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    print(sock.getsockname()[1])') || return 1
    export UCAP_PORT
    if output=$("$compose" up -d --no-deps --wait api 2>&1); then
      base="http://$("$compose" port api 3000)/v1"
      [[ $base == "http://127.0.0.1:$UCAP_PORT/v1" ]] || return 1
      return 0
    fi
    if [[ $output != *"127.0.0.1:$UCAP_PORT: bind: address already in use"* || $attempt == 3 ]]; then
      printf '%s\n' "$output" >&2
      return 1
    fi
    echo "Test API port was taken. Retrying bind ($attempt/3)." >&2
  done
}
