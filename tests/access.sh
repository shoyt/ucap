#!/usr/bin/env bash
# Disposable organization. Never accept the live project name, port or credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="ucap-access-$(cat /proc/sys/kernel/random/uuid)"
export UCAP_PORT=0
dc() { docker compose "$@"; }
sql() { dc exec -T db psql -XAtq -U postgres -d ucap -v ON_ERROR_STOP=1 -c "$1"; }
cleanup() { dc down --volumes --timeout 5; }
trap cleanup EXIT
dc up -d --wait db
dc exec -T db bash /migrations/migrate.sh
dc up -d --no-deps --wait worker api
base="http://$(dc port api 3000)/v1"
source tests/http.sh
uuid() { cat /proc/sys/kernel/random/uuid; }
secret=$(openssl rand -hex 24)
credentials=$(printf '{"username":"console-admin","password":"%s"}' "$secret")
printf %s "$credentials" | dc run --no-deps --rm -T bootstrap
request 200 POST session "$credentials"
admin=$(field token)
request 401 GET admin/access
request 200 GET admin/access '' "$admin"
actor=$(field actorId)
root=$(sql "SELECT id FROM roles WHERE name='Administrator'")
key=$(uuid)
request 403 PUT "admin/users/$actor" '{"disabled":true,"grants":[],"expectedVersion":1}' "$admin"
request 403 PUT "admin/roles/$root" '{"name":"Readers","permissions":[],"expectedVersion":1}' "$admin"
request 403 POST admin/roles '{"name":"Privileged","permissions":["access.manage"]}' "$admin"
request 403 POST admin/roles '{"name":"Fake","permissions":["not.a.permission"]}' "$admin"
echo 'PASS anonymous, self-change, protected roles and unsupported permission denied'
request 200 POST assets '{"fixture":"good","name":"Orders","authorizeReadOnly":true}' "$admin"
asset=$(field id)
key=$(uuid)
request 200 POST assets '{"fixture":"good","name":"Invoices","authorizeReadOnly":true}' "$admin"
second=$(field id)
key=$(uuid)
role_body='{"name":"Readers","permissions":["asset.read"]}'
request 200 POST admin/roles "$role_body" "$admin"
role=$(field id)
request 200 POST admin/roles "$role_body" "$admin"
[[ $(field replayed) == True && $(field id) == "$role" ]]
request 409 POST admin/roles '{"name":"Duplicate","permissions":[]}' "$admin"
grants=$(printf '[{"roleId":"%s","assetId":"%s"}]' "$role" "$asset")
pw=$(openssl rand -hex 24)
local_user=$(printf '{"username":"reader","password":"%s","grants":%s}' "$pw" "$grants")
login=$(printf '{"username":"reader","password":"%s"}' "$pw")
key=$(uuid)
request 403 POST admin/users "${local_user/$role/$root}" "$admin"
other=$(sql "INSERT INTO organizations(name) VALUES('Outside') RETURNING id")
foreign_role=$(sql "INSERT INTO roles(organization_id,name) VALUES('$other','Other') RETURNING id")
request 404 POST admin/users "${local_user/$role/$foreign_role}" "$admin"
request 404 PUT "admin/roles/$foreign_role" '{"name":"Changed","permissions":[],"expectedVersion":1}' "$admin"
request 200 POST admin/users "$local_user" "$admin"
reader=$(field id)
request 200 POST admin/users "$local_user" "$admin"
[[ $(field replayed) == True ]]
request 409 POST admin/users "${local_user/$pw/$secret}" "$admin"
unset key
request 200 POST session "$login"
reader_token=$(field token)
request 403 GET admin/access '' "$reader_token"
request 200 GET "assets/$asset" '' "$reader_token"
request 403 GET "assets/$second" '' "$reader_token"
key=$(uuid)
request 403 POST admin/roles "$role_body" "$reader_token"
request 200 PUT "admin/roles/$role" '{"name":"Readers","permissions":[],"expectedVersion":1}' "$admin"
request 403 GET "assets/$asset" '' "$reader_token"
key=$(uuid)
request 409 PUT "admin/roles/$role" '{"name":"Readers","permissions":["asset.read"],"expectedVersion":1}' "$admin"
request 200 PUT "admin/roles/$role" '{"name":"Readers","permissions":["asset.read"],"expectedVersion":2}' "$admin"
request 200 GET "assets/$asset" '' "$reader_token"
key=$(uuid)
team_body=$(printf '{"name":"Billing","memberIds":["%s"],"grants":%s}' "$reader" "${grants/$asset/$second}")
request 403 POST admin/teams "$team_body" "$reader_token"
request 403 POST admin/teams "${team_body/$reader/$actor}" "$admin"
request 403 POST admin/teams "${team_body/$role/$root}" "$admin"
request 404 POST admin/teams "${team_body/$role/$foreign_role}" "$admin"
outside=$(sql "INSERT INTO users(organization_id,username,provider,password_profile) VALUES('$other','external','service',null) RETURNING id")
request 404 POST admin/teams "${team_body/$reader/$outside}" "$admin"
foreign_asset=$(sql "INSERT INTO assets(id,organization_id,name,fixture,snapshot_digest,authorized_by)
  SELECT gen_random_uuid(),'$other','Outside',fixture,snapshot_digest,'$outside' FROM assets WHERE id='$asset' RETURNING id")
request 404 POST admin/teams "${team_body/$second/$foreign_asset}" "$admin"
foreign_team=$(sql "INSERT INTO teams(id,organization_id,name) VALUES(gen_random_uuid(),'$other','Foreign') RETURNING id")
request 400 POST admin/teams "${team_body/\"$second\"/null}" "$admin"
request 200 POST admin/teams "$team_body" "$admin"
team=$(field id)
request 200 POST admin/teams "$team_body" "$admin"
[[ $(field replayed) == True && $(field id) == "$team" ]]
request 409 POST admin/teams "${team_body/Billing/Other}" "$admin"
unset key
request 200 GET "assets/$second" '' "$reader_token"
request 403 GET admin/access '' "$reader_token"
key=$(uuid)
update=$(printf '{"name":"Billing","memberIds":[],"grants":%s,"expectedVersion":1}' "${grants/$asset/$second}")
request 404 PUT "admin/teams/$foreign_team" "$update" "$admin"
request 404 PUT "admin/teams/$team" "${update/$role/$foreign_role}" "$admin"
request 200 GET "assets/$second" '' "$reader_token"
request 200 PUT "admin/teams/$team" "$update" "$admin"
key=$(uuid)
request 409 PUT "admin/teams/$team" "$update" "$admin"
request 403 GET "assets/$second" '' "$reader_token"
request 200 GET "assets/$asset" '' "$reader_token"
echo 'PASS team scope, replay, escalation denial, foreign references, rollback, version conflict and live removal preserving direct access'
request 200 PUT "admin/users/$reader" '{"disabled":true,"grants":[],"expectedVersion":1}' "$admin"
request 401 GET session '' "$reader_token"
request 401 POST session "$login"
key=$(uuid)
request 200 PUT "admin/users/$reader" '{"disabled":false,"grants":[],"expectedVersion":2}' "$admin"
request 401 GET session '' "$reader_token"
request 200 POST session "$login"
request 403 GET "assets/$asset" '' "$(field token)"
echo 'PASS user lifecycle, restricted grants, cross-organization denial, replay, stale versions and live permission revocation'
key=$(uuid)
request 403 POST admin/service-accounts "$(printf '{"username":"robot","grants":[{"roleId":"%s","assetId":null}]}' "$role")" "$admin"
request 200 POST admin/service-accounts "$(printf '{"username":"robot","grants":%s}' "$grants")" "$admin"
bot=$(field id)
key=$(uuid)
service_team=${team_body/Billing/Robots}
request 403 POST admin/teams "${service_team/$reader/$bot}" "$admin"
path=admin/service-accounts/$bot
request 400 POST "$path/credentials" '{"days":31,"expectedVersion":1}' "$admin"
request 200 POST "$path/credentials" '{"days":2,"expectedVersion":1}' "$admin"
first=$(field token)
request 200 POST "$path/credentials" '{"days":2,"expectedVersion":1}' "$admin"
[[ $(field replayed) == True && $result != *'"token"'* ]]
request 200 GET "assets/$asset" '' "$first"
request 403 GET "assets/$second" '' "$first"
request 403 GET admin/access '' "$first"
key=$(uuid)
request 200 POST "$path/credentials" '{"days":1,"expectedVersion":2}' "$admin"
fresh=$(field token)
request 401 GET session '' "$first"
request 200 GET "assets/$asset" '' "$fresh"
key=$(uuid)
sql "UPDATE sessions SET created_at=now()-interval '2 days',expires_at=now()-interval '1 hour' WHERE user_id='$bot' AND revoked_at IS NULL"
request 401 GET session '' "$fresh"
request 200 POST "$path/credentials" '{"days":1,"expectedVersion":3}' "$admin"
fresh=$(field token)
key=$(uuid)
request 200 POST "$path/revocations" '{"expectedVersion":4}' "$admin"
request 401 GET session '' "$fresh"
key=$(uuid)
request 200 PUT "$path" '{"disabled":true,"grants":[],"expectedVersion":5}' "$admin"
key=$(uuid)
request 409 POST "$path/credentials" '{"days":1,"expectedVersion":6}' "$admin"
unset key
request 200 GET admin/access '' "$admin"
[[ $(sql "SELECT count(*) FROM access_changes") == 14 ]]
logs=$(dc logs api worker)
audit=$(sql 'SELECT details FROM access_changes')
for sensitive in "$pw" "$secret" "$first" "$fresh" "$admin"; do
  [[ $logs != *"$sensitive"* && $result != *"$sensitive"* && $audit != *"$sensitive"* ]]
done
[[ $result != *"$foreign_role"* && $result != *"$foreign_team"* && $result != *"$foreign_asset"* ]]
echo 'PASS service scope, one-time display, rotation, expiry, revocation, disable, audit count and credential redaction'
runner=node
if [[ -x '/mnt/c/Program Files/nodejs/node.exe' && $(uname -r) == *microsoft* ]]; then
  runner='/mnt/c/Program Files/nodejs/node.exe'
fi
printf %s "$credentials" | "$runner" apps/web/browser.mjs "$base" "${UCAP_RESULTS:-.local/console}"
