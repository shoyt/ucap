#!/usr/bin/env bash
# Run only on a disposable Compose project with randomly generated credentials.
set -euo pipefail
cd "$(dirname "$0")/../.."
export COMPOSE_PROJECT_NAME="ucap-ldap-$(cat /proc/sys/kernel/random/uuid)"
export UCAP_PORT=0
export COMPOSE_FILE=compose.yaml:tests/directory/compose.yaml
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  export COMPOSE_FILE="$COMPOSE_FILE:tests/directory/coverage.compose.yaml"
fi
capture_directory() {
  if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
    python3 -I -B tests/directory-coverage.py "${UCAP_RESULTS:?}/directory-coverage-$1.json" "$1"
  fi
}
export UCAP_TEST_DIRECTORY_URL=ldaps://directory:1636
dc() { docker compose "$@"; }
sql() { dc exec -T db psql -XAtq -U postgres -d ucap -v ON_ERROR_STOP=1 -c "$1"; }
cleanup() { dc down --volumes --timeout 5; }
trap cleanup EXIT
python3 -I -B scripts/prepare-project.py --prepare
dc up -d --wait directory db || { dc logs --tail 6 directory; exit 1; }
dc exec -T db bash /migrations/migrate.sh
dc up -d --no-deps --wait worker
source tests/directory/api.sh
test_api dc
source tests/http.sh
local_secret=$(openssl rand -hex 24)
ldap_secret=$(dc exec -T directory cat /tmp/password)
account() { printf '{"username":"fixture-admin","password":"%s"}' "$1"; }
account "$local_secret" | dc run --no-deps --rm -T bootstrap
subject=$(dc exec -T directory env LDAPTLS_CACERT=/tmp/cert.pem ldapsearch -LLL -x \
  -H ldaps://directory:1636 -D uid=fixture-admin,dc=example,dc=test -y /tmp/password \
  -b uid=fixture-admin,dc=example,dc=test -s base entryUUID | awk '/^entryUUID: / {print $2}')
[[ $subject =~ ^[a-f0-9-]{36}$ ]]
role=$(sql "INSERT INTO roles(organization_id,name) SELECT organization_id,'Reader' FROM users RETURNING id")
reader=$(sql "INSERT INTO users(organization_id,username,provider,password_profile,directory_dn,
  directory_subject,directory_role,directory_group)
  SELECT organization_id,username,'ldap',NULL,'uid=fixture-admin,dc=example,dc=test',
  '$subject','$role','cn=readers,dc=example,dc=test' FROM users RETURNING id")
sql "INSERT INTO role_permissions VALUES ('$role','asset.read');
  INSERT INTO role_grants(organization_id,user_id,role_id)
  SELECT organization_id,'$reader',id FROM roles"
# A second grant for the local administrator role must not escape the group mapping.
login() {
  request "$1" POST session "$(printf '{"provider":"%s","username":"fixture-admin","password":"%s"}' "$2" "$3")"
}
login 401 ldap "$local_secret"
login 401 local "$ldap_secret"
[[ $(sql 'SELECT count(*) FROM sessions') == 0 ]]
[[ $(sql "SELECT count(*) FROM identity_events WHERE event='login.denied' AND provider='ldap'") == 1 ]]
echo 'PASS same-name credentials cannot cross providers'
login 200 local "$local_secret"
admin=$(field token)
key=$(cat /proc/sys/kernel/random/uuid)
registration='{"name":"LDAP fixture","fixture":"good","authorizeReadOnly":true}'
request 200 POST assets "$registration" "$admin"
asset=$(field id)
unset key
for i in 1 2 3 4 5 6; do login 200 ldap "$ldap_secret"; done
token=$(field token)
ldap_bucket=$(printf ldap:fixture-admin | sha256sum | cut -d' ' -f1)
[[ $(sql "SELECT attempts||':'||total_attempts FROM login_windows WHERE account_key=decode('$ldap_bucket','hex')") == 1:7 ]]
request 200 GET session '' "$token"
[[ $(field userId) == "$reader" ]]
request 200 GET "assets/$asset" '' "$token"
key=$(cat /proc/sys/kernel/random/uuid)
request 403 POST assets "$registration" "$token"
unset key
echo 'PASS LDAPS bind, immutable subject, mapped reader and denied extra administrator grant'
sql "UPDATE users SET directory_group='cn=other,dc=example,dc=test' WHERE id='$reader'"
request 401 GET session '' "$token"
login 401 ldap "$ldap_secret"
sql "UPDATE users SET directory_group='cn=readers,dc=example,dc=test',directory_subject=gen_random_uuid() WHERE id='$reader'"
login 401 ldap "$ldap_secret"
sql "UPDATE users SET directory_subject='$subject',disabled=true WHERE id='$reader'"
login 401 ldap "$ldap_secret"
sql "UPDATE users SET disabled=false WHERE id='$reader'"
login 401 ldap "$local_secret"
login 429 ldap "$ldap_secret"
login 200 local "$local_secret"
echo 'PASS mapping change invalidates session, nonmember, replaced subject and disabled user denied, throttles separate'
sql "UPDATE login_windows SET starts_at=now()-interval '2 minutes'"
# Check the CLI routes the explicit provider and never retries as local.
if denied=$(account "$ldap_secret" | python3 -I -B scripts/ucap.py --provider ldap submit good --authorize-read-only 2>&1); then exit 1; fi
[[ $denied == *"HTTP 403 FORBIDDEN"* ]]
[[ $(sql "SELECT count(*) FROM identity_events WHERE provider='ldap' AND event='logout'") == 1 ]]
[[ $(sql "SELECT count(*) FROM assets") == 1 ]]
echo 'PASS directory CLI authenticated, denied registration and revoked session'
logs=$(dc logs api)
if grep -F -e "$ldap_secret" -e "$local_secret" -e "$token" -e "$admin" <<<"$logs" >/dev/null; then exit 1; fi
capture_directory mapped
export UCAP_TEST_DIRECTORY_URL=ldaps://wrong-host:1636
test_api dc
login 503 ldap "$ldap_secret"
capture_directory hostname-mismatch
export UCAP_TEST_DIRECTORY_URL=ldaps://directory:1636
dc stop directory
test_api dc
login 503 ldap "$local_secret"
login 200 local "$local_secret"
echo 'PASS hostname mismatch and directory outage fail closed, local login remains available'
# Recovery must still work without directory service and with a matching alias.
current=$(field token)
admin_id=$(sql "SELECT id FROM users WHERE provider='local'")
replacement=$(openssl rand -hex 24)
recover() {
  account "$3" | python3 -I -B scripts/recover.py --user-id "$1" --ticket "$2"
}
deny_recovery() {
  if recover "$@" 2>/dev/null; then echo 'Unexpected recovery success' >&2; exit 1; fi
}
[[ $(sql "SELECT count(*) FROM pg_roles WHERE rolname IN ('ucap_api','ucap_worker','ucap_bootstrap')
  AND has_function_privilege(rolname,'recover_local_admin(uuid,text,text,bytea,bytea)','EXECUTE')") == 0 ]]
deny_recovery "$admin_id" SHORT weak
deny_recovery "$reader" DIRECTORY "$replacement"
sql "UPDATE users SET disabled=true WHERE id='$admin_id'"
deny_recovery "$admin_id" DISABLED "$replacement"
sql "UPDATE users SET disabled=false WHERE id='$admin_id'; UPDATE role_grants SET asset_id='$asset' WHERE user_id='$admin_id'"
deny_recovery "$admin_id" SCOPED "$replacement"
sql "UPDATE role_grants SET asset_id=NULL WHERE user_id='$admin_id'"
[[ $(sql "SELECT count(*) FROM administrator_recoveries WHERE NOT succeeded") == 3 ]]
login 200 local "$local_secret"
prior=$(field token)
echo 'PASS recovery denied weak input, LDAP target, disabled account and scoped administrator'
recover "$admin_id" RECOVERY-1 "$replacement"
request 401 GET session '' "$current"
request 401 GET session '' "$prior"
login 401 local "$local_secret"
login 200 local "$replacement"
fresh=$(field token)
request 200 GET "assets/$asset" '' "$fresh"
deny_recovery "$admin_id" RECOVERY-1 "$local_secret"
request 200 GET session '' "$fresh"
login 200 local "$replacement"
[[ $(sql "SELECT count(*) FROM administrator_recoveries WHERE succeeded AND revoked_sessions>=2 AND requested_id='$admin_id'") == 1 ]]
# Simulate an old-generation insert that completed after the reset.
sql "UPDATE sessions SET revoked_at=NULL WHERE user_id='$admin_id' AND credential_generation=0"
request 401 GET session '' "$prior"
[[ $(sql "SELECT count(*) FROM users WHERE provider='ldap' AND password_hash IS NULL") == 1 ]]
logs=$(dc logs api db worker)
if grep -F -e "$replacement" -e "$fresh" <<<"$logs" >/dev/null; then exit 1; fi
echo 'PASS audited local recovery during outage, old password, stale sessions and duplicate ticket rejected'
capture_directory outage-recovery
