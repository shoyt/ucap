# Sourced only by the disposable rotation suites. No live project or backup inputs.
restore_case() (
  set -euo pipefail
  umask 077
  [[ $COMPOSE_PROJECT_NAME =~ ^ucap-(ci|access)-[0-9a-f-]{36}$ && $UCAP_PORT == 0 ]]
  local target="ucap-restore-$(cat /proc/sys/kernel/random/uuid)" key='' result
  local work data_secret key_secret before restored id
  work=$(mktemp -d)
  export GNUPGHOME="$work/gpg"
  mkdir "$GNUPGHOME" "$work/data" "$work/recovery"
  dest() { docker compose -p "$target" "$@"; }
  restored_sql() { dest exec -T db psql -XAtq -U postgres -d ucap -v ON_ERROR_STOP=1 -c "$1"; }
  cleanup_restore() {
    dest down --volumes --timeout 5
    gpgconf --kill gpg-agent
    rm -rf -- "$work"
  }
  trap cleanup_restore EXIT
  data_secret=$(openssl rand -hex 32)
  key_secret=$(openssl rand -hex 32)
  protect() {
    gpg --batch --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 \
      --output - --symmetric --cipher-algo AES256 3<<<"$1" > "$2"
  }
  recover_copy() {
    gpg --batch --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-fd 3 \
      --output - --decrypt "$2" 3<<<"$1"
  }
  # Compare the original public evidence responses, including manifests, after fresh login.
  local -A evidence=()
  local ids
  ids=$(sql "SELECT evidence_id FROM reports ORDER BY evidence_id")
  if [[ -n ${goodEvidence-} ]]; then [[ -n "$ids" ]]; fi
  for id in $ids; do
    request 200 GET "evidence/$id" '' "$bearer"
    evidence[$id]=$(printf %s "$result" | sha256sum)
  done

  local -A advice=()
  local run expected_state
  if [[ -n ${goodEvidence-} ]]; then
    for run in "$bad" "$contradictory"; do
      expected_state=failed
      if [[ $run == "$bad" ]]; then expected_state=stale; fi
      request 200 GET "assessments/$run" '' "$bearer"
      advice[$run]=$("$runner" scripts/guidance.mjs <<<"$result")
      python3 -I -B -c '
import json,sys
r=json.loads(sys.argv[1])
assert r["evidenceId"] == json.load(sys.stdin)["report"]["evidenceId"]
assert r["advisoryOnly"] and r["tools"] == [] and len(r["recommendations"]) == 2
assert all(row["source"]=="deterministic" and row["decision"]=="disabled" and row["state"]==sys.argv[2] for row in r["recommendations"]), sys.argv[2]
' "${advice[$run]}" "$expected_state" <<<"$result"
    done
  fi
  clock_ms() { python3 -I -B -c 'import time; print(time.monotonic_ns() // 1000000)'; }
  local snapshot_start snapshot_end recovery_start checked reads_done rotation_done
  if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
    local coverage_suite=system
    if [[ $COMPOSE_PROJECT_NAME == ucap-access-* ]]; then coverage_suite=access; fi
    python3 -I -B tests/runtime_coverage.py "${UCAP_RESULTS:?}/runtime-coverage-$coverage_suite-before-restore.json" before-restore
  fi
  dc stop api worker
  snapshot_start=$(clock_ms)
  local inventory="SELECT row_to_json(t)::text FROM (
    SELECT jsonb_agg(to_jsonb(r) ORDER BY to_jsonb(r)) AS records FROM reports r
    UNION ALL SELECT jsonb_agg(to_jsonb(a) ORDER BY to_jsonb(a)) FROM assessment_approvals a
    UNION ALL SELECT jsonb_agg(to_jsonb(f) ORDER BY to_jsonb(f)) FROM finding_events f
    UNION ALL SELECT jsonb_agg(to_jsonb(o) ORDER BY o.id) FROM evidence_objects o
    UNION ALL SELECT jsonb_agg(to_jsonb(e) ORDER BY to_jsonb(e)) FROM rotation_events e
  ) t ORDER BY 1"
  before=$(sql "$inventory" | sha256sum)
  dc exec -T db pg_dump -U postgres -Fc ucap | protect "$data_secret" "$work/data/db.gpg"
  dc run --rm --no-deps -T worker tar -C /evidence -cf - . | protect "$data_secret" "$work/data/objects.gpg"
  dc run --rm --no-deps -T provision tar -C /run/keys -cf - local.1.key local.2.key |
    protect "$key_secret" "$work/recovery/keys.gpg"
  snapshot_end=$(clock_ms)
  if recover_copy "$data_secret" "$work/recovery/keys.gpg" >/dev/null 2>&1; then
    echo 'FAIL data secret unlocked the recovery archive'; exit 1
  fi
  # Simulate an incomplete transfer without modifying the source archives.
  reject_short_copy() {
    head -c -32 "$2" > "$work/partial.gpg"
    [[ -s "$work/partial.gpg" ]]
    if recover_copy "$1" "$work/partial.gpg" >/dev/null 2>&1; then
      echo 'FAIL incomplete backup accepted'; exit 1
    fi
  }
  for id in db objects; do reject_short_copy "$data_secret" "$work/data/$id.gpg"; done
  reject_short_copy "$key_secret" "$work/recovery/keys.gpg"
  echo 'PASS incomplete database, object and key archives rejected before restore'
  recovery_start=$(clock_ms)
  # Verify complete streams before allowing any plaintext into the new deployment.
  for id in db objects; do recover_copy "$data_secret" "$work/data/$id.gpg" >/dev/null; done
  recover_copy "$key_secret" "$work/recovery/keys.gpg" >/dev/null
  checked=$(clock_ms)
  echo 'PASS encrypted snapshots and separate key recovery credentials'

  COMPOSE_PROJECT_NAME="$target" python3 -I -B scripts/prepare-project.py --prepare
  dest up -d --wait db
  # Provision fresh database roles and ACLs. Replace only the new disposable schema.
  dest exec -T db bash /migrations/migrate.sh >/dev/null
  recover_copy "$data_secret" "$work/data/db.gpg" |
    dest exec -T db pg_restore -U postgres -d ucap --clean --if-exists --single-transaction
  restored_sql "UPDATE sessions SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL; DELETE FROM worker_status"
  dest exec -T db bash /migrations/migrate.sh >/dev/null
  [[ $(restored_sql "$inventory" | sha256sum) == "$before" ]]
  recover_copy "$data_secret" "$work/data/objects.gpg" |
    dest run --rm --no-deps -T worker tar -C /evidence -xf -
  # The new project has only its random, unused initial key. No source volume is shared.
  recover_copy "$key_secret" "$work/recovery/keys.gpg" |
    dest run --rm --no-deps -T provision tar -C /run/keys -xf -
  # RootlessKit may have reused the stopped source's port. Allocate both
  # bindings in the host namespace, scoped to this disposable subshell.
  source tests/directory/api.sh
  local base
  dest up -d --no-deps --wait worker
  test_api dest
  request 401 GET session '' "$bearer"
  request 200 POST session "$credentials"
  restored=$(field token)
  request 200 GET admin/key-rotations '' "$restored"
  [[ $(field latest) == *canceled* && $(field activeVersion) == 2 && $(field remaining) == "$remaining" ]]
  for id in $ids; do
    request 200 GET "evidence/$id" '' "$restored"
    [[ $(printf %s "$result" | sha256sum) == "${evidence[$id]}" ]]
  done
  if [[ -n ${goodEvidence-} ]]; then
    for run in "$bad" "$contradictory"; do
      request 200 GET "assessments/$run" '' "$restored"
      [[ $("$runner" scripts/guidance.mjs <<<"$result") == "${advice[$run]}" ]]
    done
    echo 'PASS restored deterministic guidance and evidence references for stale and failed reports'
  fi
  if [[ -z $ids ]]; then
    # The concurrent writer fixture spans two versions without creating public reports.
    dest exec -T worker node --input-type=module - "$total" <<'JS'
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createPool} from "@ucap/core";
import {EvidenceStore, MountedKeys} from "@ucap/evidence";
const pool = createPool();
try {
  const store = new EvidenceStore(pool, {keys:new MountedKeys("/run/keys"), directory:"/evidence"});
  const {rows} = await pool.query(`SELECT id,organization_id,asset_id,key_version,
    (SELECT actor FROM rotations WHERE target=2) AS actor FROM evidence_objects WHERE state='verified'`);
  assert.equal(rows.length, Number(process.argv[2]));
  assert.deepEqual(new Set(rows.map(row => row.key_version)),new Set([1,2]));
  for (const row of rows) {
    const value = await store.read({organizationId:row.organization_id,assetId:row.asset_id,
      actorId:row.actor,correlationId:randomUUID()},row.id);
    assert.equal(value.toString(),"synthetic rotation observation");
  }
} finally {
  await pool.end();
}
JS
    echo "PASS restored $total synthetic reads across both key versions"
  else
    echo "PASS restored history, approvals, governance and ${#evidence[@]} public evidence responses"
  fi
  reads_done=$(clock_ms)
  echo 'PASS restored deployment rejected the source session and accepted fresh login'
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST admin/key-rotations '{"action":"resume","target":2,"version":3,"ticket":"RESTORE-1"}' "$restored"
  for _ in {1..30}; do
    sleep 1
    request 200 GET admin/key-rotations '' "$restored"
    [[ $(field latest) == *completed* ]] && break
  done
  [[ $(field latest) == *completed* && $(field remaining) == 0 && $(field retained) == "$retained" ]]
  [[ $(restored_sql "SELECT count(*) FROM evidence_objects WHERE state='verified' AND key_version=2") == "$total" ]]
  for id in $ids; do
    request 200 GET "evidence/$id" '' "$restored"
    [[ $(printf %s "$result" | sha256sum) == "${evidence[$id]}" ]]
  done
  rotation_done=$(clock_ms)
  echo "PASS independent restored rotation completed for $total objects with $retained retained"
  dc up -d --no-deps --wait worker
  test_api dc
  echo 'PASS source API restarted on a verified loopback binding'
  local scenario=system
  if [[ $COMPOSE_PROJECT_NAME == ucap-access-* ]]; then scenario=access; fi
  local output=${UCAP_RESULTS:-.local/$scenario}
  mkdir -p "$output"
  python3 -I -B - "$scenario" "$total" "$retained" "$snapshot_start" "$snapshot_end" \
    "$recovery_start" "$checked" "$reads_done" "$rotation_done" "$ids" > "$output/restore-$scenario.json" <<'PYTHON'
import json, sys
total, retained, start, end, recovery, checked, reads, rotation = map(int, sys.argv[2:10])
print(json.dumps({
    "scenario": sys.argv[1], "scope": "synthetic same-host recovery",
    "verifiedObjects": total, "retained": retained,
    "publicEvidenceIds": sorted(sys.argv[10].split()),
    "incompleteRejected": ["database", "objects", "keys"],
    "snapshotMs": end - start, "validationMs": checked - recovery,
    "verifiedReadsMs": reads - recovery, "rotationCompleteMs": rotation - recovery,
}, indent=2))
PYTHON
)
