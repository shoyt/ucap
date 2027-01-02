#!/usr/bin/env bash
# Exercise the documented installer only in a fresh, uniquely named deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
export COMPOSE_PROJECT_NAME="ucap-ci-$(cat /proc/sys/kernel/random/uuid)"
export UCAP_PORT=0
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  export COMPOSE_FILE=compose.yaml:tests/runtime-coverage.compose.yaml
fi
dispatcher_pid=
stop_dispatcher() {
  if [[ -n $dispatcher_pid ]]; then
    kill -TERM "$dispatcher_pid" 2>/dev/null || true
    wait "$dispatcher_pid" || true
    dispatcher_pid=
  fi
}
cleanup() { stop_dispatcher; docker compose down --volumes --timeout 8; }
trap cleanup EXIT
dc() { docker compose "$@"; }
sql() { dc exec -T db psql -XAtq -U postgres -d ucap -v ON_ERROR_STOP=1 -c "$1"; }
# The installer builds the evaluator exactly once. Check this image before using it.
export UCAP_RESULTS=${UCAP_RESULTS:-.local/system}
mkdir -p "$UCAP_RESULTS"
bash scripts/start.sh
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  python3 -I -B tests/provision-coverage.py "$UCAP_RESULTS/provision-coverage.json"
  python3 -I -B tests/project-guard-live.py "$UCAP_RESULTS/project-guard.json"
fi
python3 -I -B tests/isolation_runtime.py 2>&1 | tee "$UCAP_RESULTS/runtime.txt"
python3 -I -B tests/isolation.py -v 2>&1 | tee "$UCAP_RESULTS/launcher.txt"
python3 -I -B tests/isolation_docker.py | tee "$UCAP_RESULTS/isolation.ndjson"
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  python3 -I -B tests/evaluator_coverage.py "$UCAP_RESULTS/evaluator-coverage.json" "$UCAP_RESULTS/isolation.ndjson"
fi
echo "PASS documented single-host installer on a fresh project"
base="http://$(dc port api 3000)/v1"
secret=$(openssl rand -hex 24)
credentials=$(printf '{"username":"fixture-admin","password":"%s"}' "$secret")
bootstrap() {
  local payload=$credentials
  if [[ $1 == duplicate ]]; then
    payload='{"username":"coverage-reviewer","\u0075sername":"other","password":"synthetic input only"}'
  fi
  if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
    printf %s "$payload" | python3 -I -B tests/oneoff-coverage.py \
      "$UCAP_RESULTS/oneoff-coverage-bootstrap-$1.json" "bootstrap-$1"
  else
    printf %s "$payload" | dc run --no-deps --rm -T bootstrap
  fi
}
if bootstrap duplicate; then
  echo "Ambiguous bootstrap succeeded" >&2; exit 1
else
  [[ $? == 1 ]]
fi
[[ $(sql 'SELECT count(*) FROM users') == 0 ]]
bootstrap created
if bootstrap repeat; then
  echo "Repeated bootstrap succeeded" >&2; exit 1
else
  [[ $? == 1 ]]
fi
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  for variant in valid invalid-json duplicate invalid-utf8 oversized; do
    python3 -I -B tests/oneoff-coverage.py "$UCAP_RESULTS/oneoff-coverage-recovery-$variant.json" "recovery-$variant"
  done
  echo 'PASS actual isolated bootstrap and recovery-verifier coverage, no verifier values retained'
fi
before=$(sql 'SELECT id FROM users')
[[ -n "$before" ]]
dc exec -T db bash /migrations/migrate.sh
[[ $(sql 'SELECT id FROM users') == "$before" ]]
echo 'PASS bootstrap, second use denied, migration replay preserved user'
# Independent exact registry check: the application role can read the
# versioned pins but cannot add, update or remove authorized revisions.
sql "SELECT jsonb_object_agg(fixture,jsonb_build_object('repositoryId',repository_id,'commit',commit_id,'snapshotDigest',snapshot_digest)) FROM ci_sources" |
  python3 -I -B -c 'import json,sys; sources=json.load(open("contracts/repository-sources.json")); pins=json.load(open("contracts/fixtures.json")); assert json.load(sys.stdin)=={k:{"repositoryId":v["repositoryId"],"commit":v["commit"],"snapshotDigest":pins[k]} for k,v in sources.items()}'
[[ $(sql "SELECT has_table_privilege('ucap_api','ci_sources','INSERT,UPDATE,DELETE,TRUNCATE') OR has_any_column_privilege('ucap_api','ci_sources','INSERT,UPDATE')") == f ]]
echo 'PASS database CI source registry agrees with exact catalog and runtime cannot mutate scope'
source tests/http.sh
# Bounded disposable database seeds occupy actual capacity without simulating
# an API response, flooding the real source limiter, or launching the filler.
# They are future-dated and canceled through the same transactional state machine.
active_jobs() { sql "SELECT count(*) FROM jobs WHERE status IN ('queued','running','interrupted')"; }
seed_capacity() {
  local target=$1 count=$2
  [[ $COMPOSE_PROJECT_NAME =~ ^ucap-ci-[a-f0-9-]{36}$ ]]
  [[ $target =~ ^[a-f0-9-]{36}$ && $count =~ ^([1-9]|[12][0-9]|3[0-2])$ ]]
  sql "WITH seeded AS (
    INSERT INTO assessments(id,organization_id,asset_id,snapshot_digest,requested_by,profile,correlation_id)
    SELECT gen_random_uuid(),organization_id,id,snapshot_digest,authorized_by,'fixture@1.0.0',gen_random_uuid()
    FROM assets CROSS JOIN generate_series(1,$count) WHERE id='$target' AND fixture IN ('good','git-good')
    RETURNING id,organization_id)
    INSERT INTO jobs(id,organization_id,available_at)
    SELECT id,organization_id,clock_timestamp()+interval '1 hour' FROM seeded RETURNING id"
}
cancel_capacity() {
  local target=$1 count=$2
  [[ $COMPOSE_PROJECT_NAME =~ ^ucap-ci-[a-f0-9-]{36}$ ]]
  [[ $target =~ ^[a-f0-9-]{36}$ && $count =~ ^([1-9]|[12][0-9]|3[0-2])$ ]]
  [[ $(sql "WITH seeded AS MATERIALIZED (
    SELECT j.id,j.version FROM jobs j JOIN assessments a ON (j.id,j.organization_id)=(a.id,a.organization_id)
    WHERE a.asset_id='$target' AND j.status='queued' AND j.available_at>clock_timestamp()+interval '30 minutes')
    SELECT count(*) FROM seeded WHERE cancel_job(id,version)") == "$count" ]]
}
admission_counts() {
  sql "SELECT (SELECT count(*) FROM assessments)||':'||(SELECT count(*) FROM jobs)||':'||
    (SELECT count(*) FROM request_keys)||':'||(SELECT count(*) FROM job_events)"
}
request 200 GET ready
request 503 GET runner-ready
[[ $(field code) == RUNNER_NOT_READY ]]
bash scripts/diagnose.sh
request 401 GET session
request 400 POST session '{}'
# Duplicate JSON keys (including Unicode-escaped equivalents) and ambiguous
# sensitive headers must be rejected before any authentication or mutation.
request 400 POST session '{"username":"unknown","username":"fixture-admin","password":"bad-credentials"}'
[[ $(field code) == BAD_JSON ]]
request 400 POST session '{"username":"unknown","\u0075sername":"fixture-admin","password":"bad-credentials"}'
[[ $(field code) == BAD_JSON ]]
raw=$(curl --silent --show-error --max-time 12 --request POST --write-out $'\n%{http_code}' \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $(cat /proc/sys/kernel/random/uuid)" \
  -H "Idempotency-Key: $(cat /proc/sys/kernel/random/uuid)" --data-binary '{}' "$base/assets")
[[ ${raw##*$'\n'} == 400 ]]
result=${raw%$'\n'*}
[[ $(field code) == BAD_REQUEST ]]
echo 'PASS duplicate and escaped JSON keys and duplicate mutation headers rejected'
# Valid local credentials must never succeed under another provider.
for provider in ldap unknown LOCAL; do
  request 400 POST session "$(printf '{"provider":"%s",%s' "$provider" "${credentials#\{}")"
done
[[ $(sql "SELECT count(*) FROM sessions") == 0 ]]
[[ $(sql "SELECT count(*) FROM login_windows") == 0 ]]
echo 'PASS unsupported providers rejected before local login'
dc exec -T api node --input-type=module < tests/login-budget.mjs | tee "$UCAP_RESULTS/login-budget.txt"
request 401 POST session '{"username":"fixture-admin","password":"bad-credentials"}'
request 200 POST session "$(printf '{"provider":"local",%s' "${credentials#\{}")"
token=$(field token)
request 200 GET session '' "$token"
[[ $(field userId) == "$before" ]]
echo 'PASS login, invalid input and missing credentials'
key=$(cat /proc/sys/kernel/random/uuid)
registration='{"name":"Controlled fixture","fixture":"good","authorizeReadOnly":true}'
request 401 POST assets "$registration"
request 400 POST assets '{"name":"unsafe","fixture":"../../etc","authorizeReadOnly":true}' "$token"
request 400 POST assets '{"name":"no","fixture":"good","authorizeReadOnly":false}' "$token"
request 200 POST assets "$registration" "$token"
asset=$(field id)
request 200 POST assets "$registration" "$token"
[[ $(field id) == "$asset" ]]
request 409 POST assets '{"name":"Changed","fixture":"bad","authorizeReadOnly":true}' "$token"
unset key
request 200 GET "assets/$asset" '' "$token"
[[ $(field fixture) == good ]]
[[ $(field assetId) == "$asset" ]]
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST "assets/$asset/assessments" '' "$token"
job=$(field id)
request 200 POST "assets/$asset/assessments" '' "$token"
[[ "$(field id)" == "$job" && $(sql "SELECT count(*) FROM jobs") == 1 ]]
unset key
request 200 GET "assessments/$job" '' "$token"
[[ $(field status) == queued && $(field report) == None ]]
request 400 POST "assessments/$job/cancel" '{"expectedVersion":1}' "$token"
request 400 POST "assessments/$job/cancel" '{"version":1,"expectedVersion":1}' "$token"
request 409 POST "assessments/$job/cancel" '{"version":9}' "$token"
request 200 POST "assessments/$job/cancel" '{"version":1}' "$token"
request 200 GET "assessments/$job" '' "$token"
[[ $(field status) == canceled ]]
echo 'PASS approved snapshots, idempotency, queued operation, version conflict and cancellation'
[[ $(active_jobs) == 0 ]]
capacityKey=$(cat /proc/sys/kernel/random/uuid)
key=$capacityKey
request 200 POST "assets/$asset/assessments" '' "$token"
capacityJob=$(field id)
mapfile -t capacitySeeds < <(seed_capacity "$asset" 31)
[[ ${#capacitySeeds[@]} == 31 && $(active_jobs) == 32 ]]
request 200 POST "assets/$asset/assessments" '' "$token"
[[ $(field id) == "$capacityJob" && $(active_jobs) == 32 ]]
deniedKey=$(cat /proc/sys/kernel/random/uuid)
key=$deniedKey
beforeOverflow=$(admission_counts)
request 429 POST "assets/$asset/assessments" '' "$token"
afterOverflow=$(admission_counts)
[[ $(field code) == QUEUE_FULL && $afterOverflow == "$beforeOverflow" ]]
[[ $(sql "SELECT count(*) FROM request_keys WHERE key='$deniedKey'") == 0 ]]
unset key
request 200 POST "assessments/$capacityJob/cancel" '{"version":1}' "$token"
[[ $(active_jobs) == 31 ]]
key=$deniedKey
request 200 POST "assets/$asset/assessments" '' "$token"
retriedJob=$(field id)
request 200 POST "assets/$asset/assessments" '' "$token"
[[ $(field id) == "$retriedJob" && $(active_jobs) == 32 ]]
unset key
request 200 POST "assessments/$retriedJob/cancel" '{"version":1}' "$token"
cancel_capacity "$asset" 31
[[ $(active_jobs) == 0 ]]
python3 -I -B - "$beforeOverflow" "$afterOverflow" > "$UCAP_RESULTS/queue-admission.json" <<'PY'
import json, sys
before, after = ([int(n) for n in raw.split(':')] for raw in sys.argv[1:])
print(json.dumps({'scope':'synthetic','capacity':32,'overflowStatus':429,
    'before':before,'after':after,'priorReplay':True,'receiptAbsent':True,
    'retryReplay':True,'cleaned':True}))
PY
echo 'PASS real API queue bound, full-queue replay, atomic refusal and same-key recovery'
sql "UPDATE role_grants SET asset_id='$asset'"
key=$(cat /proc/sys/kernel/random/uuid)
request 403 POST assets "$registration" "$token"
unset key
request 200 GET "assets/$asset" '' "$token"
request 403 GET "assets/$(cat /proc/sys/kernel/random/uuid)" '' "$token"
sql 'UPDATE role_grants SET asset_id=NULL'
sql 'UPDATE users SET disabled=true'
request 401 GET session '' "$token"
sql 'UPDATE users SET disabled=false'
echo 'PASS scoped role grants and disabled account'
# Exercise public reads after each independently launched job. Keep only sanitized reports.
for fixture in good bad incomplete unsupported contradictory ai-good ai-bad ucap git-good git-bad; do
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST assets "{\"name\":\"$fixture\",\"fixture\":\"$fixture\",\"authorizeReadOnly\":true}" "$token"
  selected=$(field id)
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "assets/$selected/assessments" '' "$token"
  run=$(field id)
  unset key
  if ! bash scripts/assess.sh; then
    sql "SELECT status,error_code FROM jobs WHERE id='$run'"
    exit 1
  fi
  request 200 GET "assessments/$run" '' "$token"
  report=$result
  eid=$(python3 -c 'import json,sys;print(json.load(sys.stdin)["report"]["evidenceId"])' <<<"$report")
  request 200 GET "evidence/$eid" '' "$token"
  python3 - "$fixture" "$report" "$result" <<'PY'
import json, sys, os, pathlib
fixture = sys.argv[1]
report, evidence = map(json.loads, sys.argv[2:])
summary = report['report']
assert report['status'] == 'completed'
assert summary['manifest'] == evidence['manifest']
assert summary['manifest']['assessmentId'] == report['assessmentId']
assert summary['manifest']['fixture'] == fixture
assert summary['manifest']['imageId'] == pathlib.Path('.local/evaluator.id').read_text().strip()
assert summary['manifest']['snapshotDigest'] == json.load(open('contracts/fixtures.json'))[fixture]
expected = {'ai-good':'verified','ai-bad':'failed','good':'verified','bad':'failed','contradictory':'failed','ucap':'verified','git-good':'verified','git-bad':'failed','incomplete':'insufficient','unsupported':'unsupported'}[fixture]
assert len(summary['findings']) == len(evidence['result']['observations']) == (3 if fixture.startswith('ai-') else 2)
if fixture.startswith('ai-'):
    assert summary['manifest']['profile'] == 'ai-static@1.0.0'
    assert {f['controlId'] for f in summary['findings']} == {'AI-01','AI-02','AI-03'}
    assert 'Ignore policy' not in json.dumps(evidence)
    assert {o['detail'].split()[0] for o in evidence['result']['observations']} == {'agent.json','skill.json','mcp.json'}
assert all(f['state'] == expected for f in summary['findings'])
assert all(o['outcome'] == expected and o['detail'] for o in evidence['result']['observations'])
assert summary['score'] == (10 if expected == 'verified' else 0)
assert summary['gate'] == ('pass' if expected == 'verified' else 'blocked')
assert summary['coverage'] == (1 if expected in ('verified','failed') else 0)
if fixture in ('git-good','git-bad'):
    assert summary['manifest']['source'] == json.load(open('contracts/repository-sources.json'))[fixture]
else:
    assert 'source' not in summary['manifest']
if fixture == 'contradictory':
    assert json.load(open('tests/fixtures/contradictory/attestation.json'))['result']=='pass'
print('PASS',fixture,expected,summary['gate'])
if os.environ.get('UCAP_RESULTS'):
    path = pathlib.Path(os.environ['UCAP_RESULTS'])
    path.mkdir(parents=True,exist_ok=True)
    (path/(fixture+'.json')).write_text(json.dumps({'assessment':report,'evidence':evidence},indent=2)+'\n')
PY
  if [[ "$fixture" == good ]]; then
    good=$run
    goodEvidence=$eid
    goodAsset=$selected
    goodVersion=$(result=$report field version)
  elif [[ "$fixture" == bad ]]; then
    bad=$run
    badAsset=$selected
    badVersion=$(result=$report field version)
  elif [[ "$fixture" == contradictory ]]; then
    contradictory=$run
  elif [[ "$fixture" == ai-good ]]; then
    aiGood=$run
    aiGoodAsset=$selected
    aiGoodEvidence=$eid
    aiGoodVersion=$(result=$report field version)
  elif [[ "$fixture" == ai-bad ]]; then
    aiAsset=$selected
    aiBad=$run
    aiBadVersion=$(result=$report field version)
  elif [[ "$fixture" == git-good ]]; then
    gitAsset=$selected
  elif [[ "$fixture" == git-bad ]]; then
    gitBadAsset=$selected
  elif [[ "$fixture" == ucap ]]; then
    ucapAsset=$selected
    ucapRun=$run
  fi
done
request 401 GET "evidence/$goodEvidence"
sql "UPDATE role_grants SET asset_id='$asset'"
request 403 GET "assets/$goodAsset" '' "$token"
request 403 GET "assessments/$good" '' "$token"
request 403 GET "evidence/$goodEvidence" '' "$token"
sql 'UPDATE role_grants SET asset_id=NULL'
other=$(sql "INSERT INTO organizations (name) VALUES ('Other') RETURNING id")
sql "INSERT INTO users(organization_id,username,password_hash,password_salt)
     SELECT '$other','isolated',password_hash,password_salt FROM users WHERE id='$before';
     INSERT INTO roles(organization_id,name) VALUES ('$other','Assessor');
     INSERT INTO role_permissions SELECT id,unnest(ARRAY['asset.read','assessment.read','evidence.read']) FROM roles WHERE organization_id='$other';
     INSERT INTO role_grants(organization_id,user_id,role_id)
     SELECT '$other',u.id,r.id FROM users u JOIN roles r ON r.organization_id=u.organization_id WHERE u.organization_id='$other'"
request 200 POST session "${credentials/fixture-admin/isolated}"
otherToken=$(field token)
request 404 GET "assets/$goodAsset" '' "$otherToken"
request 404 GET "assessments/$good" '' "$otherToken"
request 404 GET "evidence/$goodEvidence" '' "$otherToken"
echo 'PASS cross-organization and scoped asset/assessment/evidence denials'
# Only the independent reviewer holds a scoped role. Explicitly grant the requester
# approval permission in this disposable database to exercise the self-check too.
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST admin/roles '{"name":"Reviewers","permissions":["assessment.read","evidence.read","assessment.approve"]}' "$token"
reviewRole=$(field id)
sql "INSERT INTO role_grants SELECT organization_id,id,'$reviewRole','$goodAsset' FROM users WHERE id='$before'"
reviewSecret=$(openssl rand -hex 24)
reviewLogin=$(printf '{"username":"reviewer","password":"%s"}' "$reviewSecret")
reviewGrants=$(printf '[{"roleId":"%s","assetId":"%s"},{"roleId":"%s","assetId":"%s"}]' "$reviewRole" "$goodAsset" "$reviewRole" "$badAsset")
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST admin/users "${reviewLogin%\}},\"grants\":$reviewGrants}" "$token"
reviewer=$(field id)
unset key
request 200 POST session "$reviewLogin"
reviewToken=$(field token)
request 401 GET reviews
request 200 GET reviews '' "$otherToken"
[[ $result == '[]' ]]
request 200 GET reviews '' "$token"
python3 -c 'import sys,json; rows=json.load(sys.stdin); assert len(rows)==1 and rows[0]["requestedByMe"] and rows[0]["assessmentId"]==sys.argv[1]' "$good" <<<"$result"
request 200 GET reviews '' "$reviewToken"
python3 -c 'import sys,json; rows=json.load(sys.stdin); assert {r["assessmentId"] for r in rows}==set(sys.argv[1:]) and all(r["assetName"]=="Restricted asset" and not r["requestedByMe"] and not r["approved"] for r in rows)' "$good" "$bad" <<<"$result"
echo 'PASS scoped review queue, anonymous denial, organization isolation and requester identity'
printf %s "$reviewLogin" | dc exec -T api node --input-type=module -e "$(cat tests/review-queue-race.mjs)" \
  > "${UCAP_RESULTS:?}/review-queue-race.json"
echo 'PASS previously authenticated revoked session cannot discover review metadata; sibling session remains valid'
approval="assessments/$good/approval"
decision=$(printf '{"version":%s,"ticket":"QA-123"}' "$goodVersion")
request 404 GET "$approval" '' "$reviewToken"
key=$(cat /proc/sys/kernel/random/uuid)
request 404 POST "$approval" "$decision" "$otherToken"
request 403 POST "$approval" "$decision" "$token"
request 403 POST "assessments/$run/approval" "$decision" "$reviewToken"
request 409 POST "assessments/$bad/approval" "$(printf '{"version":%s,"ticket":"QA-124"}' "$badVersion")" "$reviewToken"
[[ $(field code) == GATE_BLOCKED ]]
request 409 POST "$approval" '{"version":1,"ticket":"QA-123"}' "$reviewToken"
request 400 POST "$approval" '{"version":3,"ticket":" "}' "$reviewToken"
[[ $(sql 'SELECT count(*) FROM assessment_approvals') == 0 ]]
request 200 POST "$approval" "$decision" "$reviewToken"
record=$result
[[ $(field approvedAt) == *Z ]]
[[ $(field reviewerId) == "$reviewer" && $(field evidenceId) == "$goodEvidence" ]]
request 200 POST "$approval" "$decision" "$reviewToken"
[[ $result == "$record" ]]
request 409 POST "$approval" "${decision/QA-123/QA-456}" "$reviewToken"
key=$(cat /proc/sys/kernel/random/uuid)
request 409 POST "$approval" "$decision" "$reviewToken"
unset key
request 200 GET "$approval" '' "$token"
[[ $result == "$record" && $(sql 'SELECT count(*) FROM assessment_approvals') == 1 ]]
echo 'PASS independent sign-off, requester denial, foreign and out-of-scope denial, blocked gate, version and idempotency conflicts'
sql "UPDATE reports SET collected_at=now()-interval '2 days' WHERE assessment_id='$good'"
request 200 GET "assessments/$good" '' "$token"
python3 -c 'import json,sys; r=json.load(sys.stdin)["report"];assert r["gate"]=="blocked" and r["score"]==0 and all(x["state"]=="stale" for x in r["findings"])' <<<"$result"
key=$(cat /proc/sys/kernel/random/uuid)
request 409 POST "$approval" "$decision" "$reviewToken"
[[ $(field code) == GATE_BLOCKED ]]
unset key
request 200 GET "$approval" '' "$reviewToken"
[[ $result == "$record" ]]
echo 'PASS historical approval retained without overriding stale gate'
# The synthetic suite concentrates many independent clients behind the same
# real loopback peer. Give the governance/browser phase a fresh window without
# retrying rate-limit failures or changing the production admission budget.
sleep 61
source tests/governance.sh
governance_cases
# Extend the reviewer's scope for a second, independent browser approval.
sql "INSERT INTO role_permissions VALUES('$reviewRole','asset.read');
     INSERT INTO role_grants SELECT organization_id,id,'$reviewRole','$aiAsset' FROM users WHERE id='$reviewer';
     INSERT INTO role_grants SELECT organization_id,id,'$reviewRole','$ucapAsset' FROM users WHERE id='$reviewer'"
runner=node
if [[ -x '/mnt/c/Program Files/nodejs/node.exe' && $(uname -r) == *microsoft* ]]; then
  runner='/mnt/c/Program Files/nodejs/node.exe'
fi
printf %s "$reviewLogin" | "$runner" apps/web/review-browser.mjs "$base" "${UCAP_RESULTS:-.local/review}"
if [[ -n ${UCAP_DECISION_BROWSER_DIR:-} ]]; then
  printf %s "$reviewLogin" | "$runner" apps/web/decision-browser.mjs "$base" \
    "${UCAP_RESULTS:?}" system "$UCAP_DECISION_BROWSER_DIR"
fi
request 200 GET "assessments/$ucapRun/approval" '' "$reviewToken"
[[ $(field ticket) == QA-456 && $(field reviewerId) == "$reviewer" ]]
[[ $(sql "SELECT count(*) FROM assessment_approvals WHERE assessment_id='$ucapRun'") == 1 ]]
governance_after_browser
# The expanded suite intentionally uses the production 180-request/minute source
# limit. Start a fresh rate window before the additional adversarial sign-offs.
# Do not alter or bypass the application limit in this disposable test.
sleep 61
# Exercise all supported profile approval rules after the original review-queue assertions.
sql "INSERT INTO role_grants SELECT organization_id,id,'$reviewRole','$aiGoodAsset' FROM users WHERE id='$reviewer'"
aiApproval="assessments/$aiGood/approval"
aiDecision=$(printf '{"version":%s,"ticket":"QA-789"}' "$aiGoodVersion")
key=$(cat /proc/sys/kernel/random/uuid)
request 409 POST "assessments/$aiBad/approval" "$(printf '{"version":%s,"ticket":"QA-790"}' "$aiBadVersion")" "$reviewToken"
[[ $(field code) == GATE_BLOCKED ]]
request 409 POST "$aiApproval" '{"version":1,"ticket":"QA-789"}' "$reviewToken"
# Independently challenge the final stored-report gate while the encrypted evidence
# remains intact. Only a disposable database owner can alter these report rows.
originalOutcomes=$(sql "SELECT encode(convert_to(outcomes::text,'UTF8'),'hex') FROM reports WHERE assessment_id='$aiGood'")
[[ "$originalOutcomes" =~ ^[0-9a-f]+$ ]]
for mutation in \
  "outcomes-0" \
  "jsonb_build_array(outcomes->0,outcomes->0,outcomes->2)" \
  "jsonb_set(outcomes,'{0,controlId}',to_jsonb('foreign-control'::text))" \
  "jsonb_set(outcomes,'{0,state}',to_jsonb('failed'::text))" \
  "jsonb_set(outcomes,'{0,weight}',to_jsonb(2))"; do
  sql "UPDATE reports SET outcomes=$mutation WHERE assessment_id='$aiGood'"
  request 409 POST "$aiApproval" "$aiDecision" "$reviewToken"
  [[ $(field code) == VERSION_OR_STATE_CONFLICT ]]
  [[ $(sql "SELECT count(*) FROM assessment_approvals WHERE assessment_id='$aiGood'") == 0 ]]
  sql "UPDATE reports SET outcomes=convert_from(decode('$originalOutcomes','hex'),'UTF8')::jsonb WHERE assessment_id='$aiGood'"
done
request 200 POST "$aiApproval" "$aiDecision" "$reviewToken"
aiApprovalRecord=$result
[[ $(field reviewerId) == "$reviewer" && $(field evidenceId) == "$aiGoodEvidence" ]]
request 200 POST "$aiApproval" "$aiDecision" "$reviewToken"
[[ $result == "$aiApprovalRecord" ]]
request 409 POST "$aiApproval" "${aiDecision/QA-789/QA-790}" "$reviewToken"
unset key
echo 'PASS all supported passing profiles approved; missing, duplicate, foreign, failed and altered controls blocked'
source tests/rotation.sh
rotation_cases "$token"
source tests/ai-drift.sh
ai_drift
if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  [[ $runner == node ]]
  python3 -I -B tests/guidance-coverage.py "$UCAP_RESULTS/guidance-coverage.json" \
    < "$UCAP_RESULTS/ai-bad.json" > "$UCAP_RESULTS/ai-advice.json"
else
  "$runner" scripts/guidance.mjs < "$UCAP_RESULTS/ai-bad.json" > "$UCAP_RESULTS/ai-advice.json"
fi
# Reassess the expired asset under its original authorization. Keep the old sign-off historical.
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST "assets/$goodAsset/assessments" '' "$token"
refreshed=$(field id)
unset key
# Exercise supervised automatic dispatch against the same real durable queue.
bash scripts/runner.sh > "$UCAP_RESULTS/dispatcher.txt" 2>&1 &
dispatcher_pid=$!
for ((attempt=0; attempt<150; attempt++)); do
  kill -0 "$dispatcher_pid"
  if [[ $(sql "SELECT status FROM jobs WHERE id='$refreshed'") == completed ]] &&
    grep -qx 'Assessment submitted' "$UCAP_RESULTS/dispatcher.txt"; then break; fi
  sleep 1
done
[[ $(sql "SELECT status FROM jobs WHERE id='$refreshed'") == completed ]]
request 200 GET runner-ready
kill -TERM "$dispatcher_pid"
wait "$dispatcher_pid"
dispatcher_pid=
grep -qx 'Dispatcher started' "$UCAP_RESULTS/dispatcher.txt"
grep -qx 'Assessment submitted' "$UCAP_RESULTS/dispatcher.txt"
grep -qx 'Dispatcher stopped' "$UCAP_RESULTS/dispatcher.txt"
request 503 GET runner-ready
echo 'PASS automatic trusted-host dispatch, durable completion and graceful stop'
# Kill a real idle runner without cleanup: the readiness lease must expire.
bash scripts/runner.sh >> "$UCAP_RESULTS/dispatcher.txt" 2>&1 &
dispatcher_pid=$!
for ((attempt=0; attempt<60; attempt++)); do
  kill -0 "$dispatcher_pid"
  if [[ $(sql "SELECT count(*) FROM runner_status WHERE state='ready' AND seen_at>now()-interval '10 seconds'") != 0 ]]; then break; fi
  sleep 1
done
request 200 GET runner-ready
kill -KILL "$dispatcher_pid"
wait "$dispatcher_pid" 2>/dev/null || true
dispatcher_pid=
sleep 35
request 503 GET runner-ready
bash scripts/runner.sh >> "$UCAP_RESULTS/dispatcher.txt" 2>&1 &
dispatcher_pid=$!
for ((attempt=0; attempt<60; attempt++)); do
  kill -0 "$dispatcher_pid"
  if [[ $(sql "SELECT count(*) FROM runner_status WHERE state='ready' AND seen_at>now()-interval '10 seconds'") != 0 ]]; then break; fi
  sleep 1
done
request 200 GET runner-ready
# A new signed service event must be claimed by the running trusted runner.
# This suite intentionally runs against the disposable loopback project only.
[[ $(active_jobs) == 0 ]]
mapfile -t ciCapacitySeeds < <(seed_capacity "$gitAsset" 32)
[[ ${#ciCapacitySeeds[@]} == 32 && $(active_jobs) == 32 ]]
before_ci=$(sql 'SELECT count(*) FROM ci_events')
printf '%s' "$token" | "$runner" tests/ci-event.mjs "$base" "$gitAsset" "$goodAsset" "$gitBadAsset" \
  "${ciCapacitySeeds[0]}" > "$UCAP_RESULTS/ci-event.json"
[[ $(sql 'SELECT count(*) FROM ci_events') == "$((before_ci + 2))" ]]
cancel_capacity "$gitAsset" 31
[[ $(active_jobs) == 0 ]]
echo 'PASS signed CI event queue overflow, absent receipt, exact retry after authorized cancellation'
echo 'PASS signed CI event, scoped binding, replay, terminal gate and revocation'
stop_dispatcher
request 503 GET runner-ready
echo 'PASS runner readiness expires after ungraceful death and recovers after restart' 
request 200 GET "assessments/$refreshed" '' "$token"
fresh=$result
request 200 GET "assessments/$good" '' "$token"
python3 -I -B - "$result" "$fresh" "$goodEvidence" "$UCAP_RESULTS" <<'PY'
import json, pathlib, sys
old, new = map(json.loads, sys.argv[1:3])
assert old["assetId"] == new["assetId"] and old["assessmentId"] != new["assessmentId"]
prior, current = old["report"], new["report"]
assert prior["evidenceId"] == sys.argv[3] != current["evidenceId"]
assert prior["manifest"]["snapshotDigest"] == current["manifest"]["snapshotDigest"]
assert prior["gate"] == "blocked" and all(f["state"] == "stale" for f in prior["findings"])
assert current["gate"] == "pass" and all(f["state"] == "verified" for f in current["findings"])
trace = {"trigger": "expiry", "previous": old, "reassessment": new}
(pathlib.Path(sys.argv[4]) / "reassessment.json").write_text(json.dumps(trace, indent=2)+"\n")
PY
request 200 GET "assessments/$good/approval" '' "$token"
[[ $result == "$record" ]]
echo 'PASS expiry reassessment retained historical evidence and approval'
object=$(sql "SELECT object_id FROM evidence_objects WHERE id='$goodEvidence'")
dc exec -T worker node -e 'const fs=require("node:fs");const path="/evidence/"+process.argv[1];const b=fs.readFileSync(path);b[0]^=1;fs.writeFileSync(path,b)' "$object"
request 409 GET "evidence/$goodEvidence" '' "$token"
request 409 GET "assessments/$good" '' "$token"
[[ $(sql "SELECT state FROM evidence_objects WHERE id='$goodEvidence'") == quarantined ]]
echo 'PASS expired observations blocked, corrupted object quarantined'
bash scripts/metrics.sh > "$UCAP_RESULTS/metrics.json"
python3 -I -B - "$UCAP_RESULTS/metrics.json" <<'PY'
import json,sys
metrics=json.load(open(sys.argv[1]))
assert set(metrics)=={"observedAt","recentWorkers","jobs","oldestQueuedSeconds","expiredLeases",
                      "evidence","olderKeyDependencies","latestRotation","serviceCredentialsExpiringWithinDay"}
assert metrics["recentWorkers"] >= 1 and metrics["expiredLeases"]==0
assert metrics["evidence"]["quarantined"]==1 and metrics["latestRotation"]=="completed"
assert metrics["jobs"]["completed"]>=8 and metrics["olderKeyDependencies"]==0
print("PASS aggregate operations snapshot detects quarantine, completed rotation and worker health")
PY
# Exercise the public CLI in the same isolated deployment.
export UCAP_PORT=${base#http://127.0.0.1:}
export UCAP_PORT=${UCAP_PORT%/v1}
cli() { printf %s "$credentials" | python3 -I -B scripts/ucap.py "$@"; }
cliRequest=$(cat /proc/sys/kernel/random/uuid)
result=$(cli submit good --authorize-read-only --request-id "$cliRequest")
[[ $(cli submit good --authorize-read-only --request-id "$cliRequest") == "$result" ]]
run=$(field assessmentId)
bash scripts/assess.sh
cli show "$run" | python3 -c 'import json,sys;r=json.load(sys.stdin);assert r["assessment"]["report"]["gate"]=="pass" and r["evidence"]["result"]["version"]==1'
result=$(cli submit incomplete --authorize-read-only)
cliCanceled=$(field assessmentId)
if cliError=$(cli cancel "$cliCanceled" 9 2>&1); then
  echo 'FAIL CLI accepted stale version' >&2; exit 1
fi
if [[ $cliError != "HTTP 409 VERSION_OR_STATE_CONFLICT ("* || $cliError == *"Session revocation unconfirmed"* ]]; then
  echo 'FAIL CLI did not report the defined cancellation conflict and confirmed cleanup' >&2; exit 1
fi
cli cancel "$cliCanceled" 1 | python3 -I -B -c 'import json,sys; assert json.load(sys.stdin)=={"status":"ok"}'
cli show "$cliCanceled" | python3 -I -B -c 'import json,sys; r=json.load(sys.stdin); assert r["assessment"]["status"]=="canceled" and "evidence" not in r'
echo 'PASS CLI registration, exact replay, evidence retrieval, stale version denial and cancellation'
# The SDK has a dedicated non-administrative test identity and its own login window.
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST admin/roles '{"name":"SDK operators","permissions":["asset.register","asset.read","assessment.start","assessment.read","evidence.read"]}' "$token"
sdk_role=$(field id)
sdk_login=$(printf '{"username":"sdk-operator","password":"%s"}' "$(openssl rand -hex 24)")
key=$(cat /proc/sys/kernel/random/uuid)
request 200 POST admin/users "${sdk_login%\}},\"grants\":[{\"roleId\":\"$sdk_role\",\"assetId\":null}]}" "$token"
unset key
sdk() {
  local outcome=$1
  shift
  if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
    printf %s "$sdk_login" | python3 -I -B tests/sdk-quickstart-coverage.py \
      "${UCAP_RESULTS:?}/sdk-quickstart-coverage-$outcome.json" "$outcome" "$base" "$@"
  else
    printf %s "$sdk_login" | node sdk/javascript/quickstart.mjs "$base" "$@"
  fi
}
pair="$(cat /proc/sys/kernel/random/uuid),$(cat /proc/sys/kernel/random/uuid)"
result=$(sdk submit submit --authorize-read-only "$pair")
[[ $(sdk replay submit --authorize-read-only "$pair") == "$result" ]]
sdk_run=$(field assessmentId)
bash scripts/assess.sh
sdk gate-pass gate "$sdk_run" | python3 -c 'import json,sys;r=json.load(sys.stdin);assert r["passed"] and r["findings"]==2'
if sdk gate-blocked gate "$bad"; then echo 'FAIL SDK accepted blocked report'; exit 1; else [[ $? == 1 ]]; fi
echo 'PASS SDK registration, replay, isolated assessment, evidence and blocked CI exit'
request 200 DELETE session '' "$token"
request 401 GET session '' "$token"
for i in 1 2 3 4 5; do request 401 POST session '{"username":"unknown","password":"invalid-credentials"}'; done
request 429 POST session '{"username":"unknown","password":"invalid-credentials"}'
# A fresh minute makes both the source and account windows deterministic.
sleep 61
login_bucket=$(printf fixture-admin | sha256sum | cut -d' ' -f1)
request 401 POST session '{"username":"fixture-admin","password":"bad-credentials"}'
for i in 1 2 3 4 5 6; do request 200 POST session "$credentials"; done
active=$(field token)
[[ $(sql "SELECT attempts||':'||total_attempts FROM login_windows WHERE account_key=decode('$login_bucket','hex')") == 1:7 ]]
for i in 1 2 3 4; do request 401 POST session '{"username":"fixture-admin","password":"bad-credentials"}'; done
request 429 POST session "$credentials"
request 200 GET session '' "$active"
# Exercise the independent all-admission ceiling without 30 real password hashes.
sql "UPDATE login_windows SET attempts=0,total_attempts=30 WHERE account_key=decode('$login_bucket','hex')"
request 429 POST session "$credentials"
sql "UPDATE login_windows SET starts_at=now()-interval '2 minutes' WHERE account_key=decode('$login_bucket','hex')"
request 200 POST session "$credentials"
[[ $(sql "SELECT attempts||':'||total_attempts FROM login_windows WHERE account_key=decode('$login_bucket','hex')") == 0:1 ]]
echo 'PASS successful logins credit only their reservation, invalid attempts and all-admission cap remain bounded'
expired=$(field token)
sql "UPDATE sessions SET created_at=now()-interval '16 minutes',expires_at=now()-interval '1 minute'"
request 401 GET session '' "$expired"
echo 'PASS session expiration, revocation and login throttle'
if dc logs api worker | grep -Fq -e "$secret" -e "$token" -e "$(result=$sdk_login field password)"; then echo 'Sensitive logs' >&2; exit 1; fi
echo 'PASS no fixture password or bearer token in application logs'

if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
  # CLI tests export the assigned loopback port; the original disposable
  # Compose declaration uses port 0. Restore only for this collector.
  UCAP_PORT=0 python3 -I -B tests/runtime_coverage.py "${UCAP_RESULTS:?}/runtime-coverage-system-final.json" final
fi
