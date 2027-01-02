#!/usr/bin/env bash
# Disposable organization. Never accept the live project name, port or credentials.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="ucap-access-$(cat /proc/sys/kernel/random/uuid)"
export UCAP_PORT=0
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  export COMPOSE_FILE=compose.yaml:tests/runtime-coverage.compose.yaml
fi
dc() { docker compose "$@"; }
sql() { dc exec -T db psql -XAtq -U postgres -d ucap -v ON_ERROR_STOP=1 -c "$1"; }
cleanup() { dc down --volumes --timeout 5; }
trap cleanup EXIT
python3 -I -B scripts/prepare-project.py --prepare
dc up -d --wait db
dc exec -T db bash /migrations/migrate.sh
dc exec -T db psql -Xq -U postgres -d ucap -v ON_ERROR_STOP=1 < tests/verify-framework.sql
echo "PASS versioned framework provenance, narrow mappings and immutable service access"
dc up -d --no-deps --wait worker api
base="http://$(dc port api 3000)/v1"
source tests/http.sh
uuid() { cat /proc/sys/kernel/random/uuid; }
secret=$(openssl rand -hex 24)
credentials=$(printf '{"username":"console-admin","password":"%s"}' "$secret")
printf %s "$credentials" | dc run --no-deps --rm -T bootstrap
request 200 POST session "$credentials"
admin=$(field token)
request 401 GET assets
request 401 GET admin/access
request 200 GET admin/access '' "$admin"
actor=$(field actorId)
# Exercise the same mixed-case and non-ASCII ordering across database base images.
sql "INSERT INTO roles(organization_id,name)
  SELECT organization_id,label FROM users CROSS JOIN
    (VALUES ('Álpha'),('Zeta'),('alpha'),('βeta')) names(label) WHERE users.id='$actor'"
request 200 GET admin/access '' "$admin"
python3 -c '
import json,sys
roles = [r["name"] for r in json.load(sys.stdin)["roles"]]
assert roles == sorted(roles) and {"Álpha","Zeta","alpha","βeta"} <= set(roles)
' <<<"$result"
sql "DELETE FROM roles WHERE organization_id=(SELECT organization_id FROM users WHERE id='$actor')
  AND name IN ('Álpha','Zeta','alpha','βeta')"
echo "PASS byte ordering across mixed-case and non-ASCII role names"
root=$(sql "SELECT id FROM roles WHERE name='Administrator'")
key=$(uuid)
request 403 PUT "admin/users/$actor" '{"disabled":true,"grants":[],"version":1}' "$admin"
request 403 PUT "admin/roles/$root" '{"name":"Readers","permissions":[],"version":1}' "$admin"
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
request 404 PUT "admin/roles/$foreign_role" '{"name":"Changed","permissions":[],"version":1}' "$admin"
request 200 POST admin/users "$local_user" "$admin"
reader=$(field id)
request 200 POST admin/users "$local_user" "$admin"
[[ $(field replayed) == True ]]
request 409 POST admin/users "${local_user/$pw/$secret}" "$admin"
unset key
request 200 POST session "$login"
reader_token=$(field token)
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  printf '%s\n%s' "$reader_token" "$admin" | python3 -I -B tests/sdk-quickstart-coverage.py \
    "${UCAP_RESULTS:?}/sdk-quickstart-coverage-access.json" access "$base" "$asset" "$second"
else
  printf '%s\n%s' "$reader_token" "$admin" | node sdk/javascript/access.mjs "$base" "$asset" "$second"
fi
request 403 GET admin/key-rotations '' "$reader_token"
request 403 GET admin/access '' "$reader_token"
request 200 GET "assets/$asset" '' "$reader_token"
request 403 GET "assets/$second" '' "$reader_token"
key=$(uuid)
request 403 POST admin/roles "$role_body" "$reader_token"
request 200 PUT "admin/roles/$role" '{"name":"Readers","permissions":[],"version":1}' "$admin"
# Recreate the stored receipt shape from the earlier applied versioned contract.
sql "UPDATE access_changes SET details=(details-'version')||jsonb_build_object('expectedVersion',details->'version')
  WHERE actor='$actor' AND request_key='$key' AND details ? 'version'"
request 200 PUT "admin/roles/$role" '{"name":"Readers","permissions":[],"version":1}' "$admin"
[[ $(field replayed) == True && $(field version) == 2 ]]
request 409 PUT "admin/roles/$role" '{"name":"Changed","permissions":[],"version":1}' "$admin"
[[ $(sql "SELECT count(*) FROM access_changes WHERE actor='$actor' AND request_key='$key' AND details ? 'expectedVersion'") == 1 ]]
echo 'PASS historical role mutation receipt replayed through version-only contract'
request 403 GET "assets/$asset" '' "$reader_token"
key=$(uuid)
request 409 PUT "admin/roles/$role" '{"name":"Readers","permissions":["asset.read"],"version":1}' "$admin"
request 200 PUT "admin/roles/$role" '{"name":"Readers","permissions":["asset.read"],"version":2}' "$admin"
request 200 GET "assets/$asset" '' "$reader_token"
key=$(uuid)
# The direct role remains read-only. Only the team can authorize this job.
request 200 POST admin/roles '{"name":"Team assessors","permissions":["asset.read","assessment.start","assessment.approve","assessment.read","evidence.read"]}' "$admin"
assessor=$(field id)
key=$(uuid)
team_grants=$(printf '[{"roleId":"%s","assetId":"%s"}]' "$assessor" "$second")
team_body=$(printf '{"name":"Billing","memberIds":["%s"],"grants":%s}' "$reader" "$team_grants")
request 403 POST admin/teams "$team_body" "$reader_token"
request 403 POST admin/teams "${team_body/$reader/$actor}" "$admin"
request 403 POST admin/teams "${team_body/$assessor/$root}" "$admin"
request 404 POST admin/teams "${team_body/$assessor/$foreign_role}" "$admin"
directory_user=$(sql "INSERT INTO users(organization_id,username,provider,password_profile,directory_dn,
  directory_subject,directory_group,directory_role)
  SELECT organization_id,'mapped-reader','ldap',NULL,'uid=mapped-reader,dc=example,dc=test',
  gen_random_uuid(),'cn=readers,dc=example,dc=test',id FROM roles WHERE id='$role' RETURNING id")
request 403 POST admin/teams "${team_body/$reader/$directory_user}" "$admin"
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
update=$(printf '{"name":"Billing","memberIds":[],"grants":%s,"version":1}' "$team_grants")
request 404 PUT "admin/teams/$foreign_team" "$update" "$admin"
request 404 PUT "admin/teams/$team" "${update/$assessor/$foreign_role}" "$admin"
request 200 GET "assets/$second" '' "$reader_token"
request 403 POST "assets/$asset/assessments" '' "$reader_token"
request 200 POST "assets/$second/assessments" '' "$reader_token"
job=$(field id)
request 200 GET assets '' "$reader_token"
python3 -c 'import json,sys
a={item["assetId"]:item for item in json.load(sys.stdin)["assets"]}
first,second,job=sys.argv[1:]
assert set(a)=={first,second}
assert not a[first]["canStart"] and not a[first]["canInspect"] and not a[first]["canRead"] and a[first]["history"]==[]
assert a[second]["canInspect"] and a[second]["canStart"] and a[second]["canRead"]
assert a[second]["history"][0]["assessmentId"]==job' "$asset" "$second" "$job" <<<"$result"
key=$(uuid)
request 403 POST "assessments/$job/approval" '{"ticket":"QA-12","version":1}' "$reader_token"
request 404 GET "assessments/$job/approval" '' "$reader_token"
[[ $(sql 'SELECT count(*) FROM assessment_approvals') == 0 ]]
echo 'PASS requester with explicit approval permission cannot approve own queued job'
claimed=$(dc exec -T worker node apps/worker/dist/claim.js)
[[ $(result=$claimed field jobId) == "$job" ]]
# Only the launcher identity crosses the worker command boundary; fixture and
# digest are claim response metadata, never attempt request properties.
attempt=$(python3 -c 'import json,sys; j=json.load(sys.stdin); print(json.dumps({k:j[k] for k in ("jobId","fence")}))' <<<"$claimed")
org=$(sql "SELECT organization_id FROM assessments WHERE id='$job'")
mkdir -p "${UCAP_RESULTS:-.local/console}"
completion_probe() {
  printf %s "$attempt" | dc exec -T worker node --input-type=module -e "$(cat tests/worker-completion-fence.mjs)" "$1" "$org" \
    > "${UCAP_RESULTS:-.local/console}/worker-completion-$1.json"
}
completion_probe active
heartbeat() { printf %s "$attempt" | dc exec -T worker node apps/worker/dist/heartbeat.js; }
[[ $(heartbeat) == '{"active":true}' ]]
key=$(uuid)
request 200 PUT "admin/teams/$team" "$update" "$admin"
sql "UPDATE access_changes SET details=(details-'version')||jsonb_build_object('expectedVersion',details->'version')
  WHERE actor='$actor' AND request_key='$key' AND details ? 'version'"
request 200 PUT "admin/teams/$team" "$update" "$admin"
[[ $(field replayed) == True && $(field version) == 2 ]]
[[ $(sql "SELECT count(*) FROM access_changes WHERE actor='$actor' AND request_key='$key' AND details ? 'expectedVersion'") == 1 ]]
[[ $(heartbeat) == '{"active":false}' ]]
completion_probe revoked
echo 'PASS real PostgreSQL completion authorization lock excludes concurrent grant mutation until commit; committed revocation denied'
failure=$(python3 -c 'import json,sys; print(json.dumps(dict(json.load(sys.stdin),error="SANDBOX_FAILED")))' <<<"$attempt")
if printf %s "$failure" | dc exec -T worker node apps/worker/dist/finish.js; then exit 1; fi
[[ $(sql "SELECT status||':'||error_code FROM jobs WHERE id='$job'") == failed:SCOPE_REVOKED ]]
[[ $(sql "SELECT count(*) FROM job_events WHERE job_id='$job' AND status='failed' AND error_code='SCOPE_REVOKED'") == 1 ]]
[[ $(sql "SELECT count(*) FROM reports WHERE assessment_id='$job'") == 0 ]]
[[ $(sql "SELECT count(*) FROM evidence_objects WHERE assessment_id='$job'") == 0 ]]
key=$(uuid)
request 403 POST "assets/$second/assessments" '' "$reader_token"
echo 'PASS mapped LDAP membership denied, team-only job claimed, heartbeat stopped after removal, revoked job failed without report or evidence'
key=$(uuid)
request 409 PUT "admin/teams/$team" "$update" "$admin"
request 403 GET "assets/$second" '' "$reader_token"
request 200 GET "assets/$asset" '' "$reader_token"
request 200 GET assets '' "$reader_token"
[[ $result == *"$asset"* && $result != *"$second"* && $result != *"$job"* ]]
echo 'PASS asset registry filters tenant, scoped actions, history and live removal'
echo 'PASS team scope, replay, escalation denial, foreign references, rollback, version conflict and live removal preserving direct access'
request 200 PUT "admin/users/$reader" '{"disabled":true,"grants":[],"version":1}' "$admin"
request 401 GET session '' "$reader_token"
request 401 POST session "$login"
key=$(uuid)
request 200 PUT "admin/users/$reader" '{"disabled":false,"grants":[],"version":2}' "$admin"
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
request 400 POST "$path/credentials" '{"days":31,"version":1}' "$admin"
request 200 POST "$path/credentials" '{"days":2,"version":1}' "$admin"
first=$(field token)
request 200 POST "$path/credentials" '{"days":2,"version":1}' "$admin"
[[ $(field replayed) == True && $result != *'"token"'* ]]
request 200 GET "assets/$asset" '' "$first"
request 403 GET "assets/$second" '' "$first"
request 403 GET admin/access '' "$first"
key=$(uuid)
request 200 POST "$path/credentials" '{"days":1,"version":2}' "$admin"
fresh=$(field token)
request 401 GET session '' "$first"
request 200 GET "assets/$asset" '' "$fresh"
key=$(uuid)
sql "UPDATE sessions SET created_at=now()-interval '2 days',expires_at=now()-interval '1 hour' WHERE user_id='$bot' AND revoked_at IS NULL"
request 401 GET session '' "$fresh"
request 200 POST "$path/credentials" '{"days":1,"version":3}' "$admin"
fresh=$(field token)
key=$(uuid)
request 200 POST "$path/revocations" '{"version":4}' "$admin"
request 401 GET session '' "$fresh"
key=$(uuid)
request 200 PUT "$path" '{"disabled":true,"grants":[],"version":5}' "$admin"
key=$(uuid)
request 409 POST "$path/credentials" '{"days":1,"version":6}' "$admin"
unset key
request 200 GET admin/access '' "$admin"
[[ $(sql "SELECT count(*) FROM access_changes") == 15 ]]
logs=$(dc logs api worker)
audit=$(sql 'SELECT details FROM access_changes')
for sensitive in "$pw" "$secret" "$first" "$fresh" "$admin"; do
  [[ $logs != *"$sensitive"* && $result != *"$sensitive"* && $audit != *"$sensitive"* ]]
done
[[ $result != *"$foreign_role"* && $result != *"$foreign_team"* && $result != *"$foreign_asset"* ]]
echo 'PASS service scope, one-time display, rotation, expiry, revocation, disable, audit count and credential redaction'
# Execute the actual Authenticator, using a single controlled interposition only
# after the real account read. The admin bearer reaches Node only via stdin.
mkdir -p "${UCAP_RESULTS:-.local/console}"
printf %s "$admin" | dc exec -T api node --input-type=module -e "$(cat tests/identity-race.mjs)" \
  > "${UCAP_RESULTS:-.local/console}/identity-race.json"
echo 'PASS committed account disable between verifier read and session issue; existing and fresh session revocation'
source tests/rotation.sh
rotation_cases "$admin"
# A fresh production admission window for the two independent browser executions.
sleep 61
# Only this explicitly new fixture has never had an assessment; Orders was
# exercised by the SDK and key-rotation suite before the browser runs.
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST assets '{"fixture":"good","name":"Fresh inventory","authorizeReadOnly":true}' "$admin"
unset key
runner=node
if [[ -x '/mnt/c/Program Files/nodejs/node.exe' && $(uname -r) == *microsoft* ]]; then
  runner='/mnt/c/Program Files/nodejs/node.exe'
fi
before_queue=$(sql "SELECT count(*) FROM assessments WHERE asset_id='$second'")
printf %s "$credentials" | "$runner" apps/web/browser.mjs "$base" "${UCAP_RESULTS:-.local/console}"
# These fixed browser-created targets did not exist in the pre-browser fixture.
# Exact replay after both discarded responses must not append any additional audit mutation.
[[ $(sql "SELECT count(*) FROM access_changes c JOIN roles r ON c.target=r.id WHERE r.name='Retry auditors' AND c.action='adminCreateRole'") == 1 ]]
[[ $(sql "SELECT count(*) FROM access_changes c JOIN users u ON c.target=u.id WHERE u.username='audit-user' AND c.action='adminCreateUser'") == 1 ]]
[[ $(sql "SELECT count(*) FROM access_changes c JOIN users u ON c.target=u.id WHERE u.username='deploy-check' AND c.action='adminRotate'") == 2 ]]
[[ $(sql "SELECT count(*) FROM access_changes c JOIN users u ON c.target=u.id WHERE u.username='deploy-check' AND c.action='adminRotate' AND c.result_version=3") == 1 ]]
python3 -I -B - "${UCAP_RESULTS:-.local/console}/editor-retry.json" <<'PYEDITOR'
import json,sys
from pathlib import Path
path=Path(sys.argv[1])
proof=json.loads(path.read_text())
assert "databaseExactlyOnce" not in proof
proof["databaseExactlyOnce"]=True
path.write_text(json.dumps(proof)+"\n")
PYEDITOR
echo 'PASS exactly one durable admin mutation per replayed intent, with one-time issuance and rotation'
after_queue=$(sql "SELECT count(*) FROM assessments WHERE asset_id='$second'")
[[ $after_queue == "$((before_queue + 1))" ]]
python3 -I -B - "${UCAP_RESULTS:-.local/console}/asset-retry.json" <<'PYPROOF'
import json,sys
from pathlib import Path
path=Path(sys.argv[1])
proof=json.loads(path.read_text())
assert "databaseExactlyOne" not in proof
proof["databaseExactlyOne"]=True
path.write_text(json.dumps(proof)+"\n")
PYPROOF
echo 'PASS exactly one durable assessment for three delivered requests and aborted new intent'
if [[ -n ${UCAP_DECISION_BROWSER_DIR:-} ]]; then
  printf %s "$credentials" | "$runner" apps/web/decision-browser.mjs "$base" \
    "${UCAP_RESULTS:?}" access "$UCAP_DECISION_BROWSER_DIR"
fi

# Direct distinct Linux loopback peers in the disposable API container;
# spoofed forwarded headers cannot acquire new budgets.
pressure="${UCAP_RESULTS:-.local/console}/source-pressure.json"
printf %s "$admin" | dc exec -T api node --input-type=module -e "$(cat tests/source-pressure.mjs)" > "$pressure"
echo 'PASS distinct peer login budgets, forwarded-header denial and active bearer access during credential pressure'

if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  python3 -I -B tests/runtime_coverage.py "${UCAP_RESULTS:?}/runtime-coverage-access-final.json" final
fi
