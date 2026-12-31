# Shared HTTP assertions for disposable Compose deployments.
request(){
  local expected=$1 method=$2 path=$3 body=${4-} bearer=${5-} raw
  local args=(--silent --show-error --max-time 12 --request "$method" --write-out $'\n%{http_code}')
  if [[ -n "$body" ]]; then args+=(-H 'Content-Type: application/json' --data-binary @-); fi
  if [[ -n "$bearer" ]]; then exec 3<<<"Authorization: Bearer $bearer"; args+=(-H @/dev/fd/3); fi
  if [[ -n "${key-}" ]]; then args+=(-H "Idempotency-Key: $key"); fi
  raw=$(printf %s "$body" | curl "${args[@]}" "$base/$path")
  [[ ${raw##*$'\n'} == "$expected" ]] || { echo "FAIL $method $path expected $expected, got ${raw##*$'\n'}" >&2; exit 1; }
  result=${raw%$'\n'*}
}
field(){ python3 -c 'import json,sys;print(json.load(sys.stdin)[sys.argv[1]])' "$1" <<<"$result"; }
