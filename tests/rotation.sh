# Only sourced by the disposable Compose suites. Stop between activation and rewrap.
rotation_cases() {
  local bearer=$1 path=admin/key-rotations key result start count
  start='{"action":"start","target":2,"version":0,"ticket":"ROT-123"}'
  key=$(cat /proc/sys/kernel/random/uuid)
  request 401 GET "$path"
  request 200 GET "$path" '' "$bearer"
  [[ $(field activeVersion) == 1 && $(field latest) == None ]]
  request 409 POST "$path" "$start" "$bearer"
  dc run --no-deps --rm -T provision node deploy/provision.mjs stage 2
  if dc run --no-deps --rm -T provision node deploy/provision.mjs stage 2 >/dev/null 2>&1; then
    echo 'FAIL key overwrite allowed'; exit 1
  fi
  if [[ ${UCAP_RUNTIME_COVERAGE:-0} == 1 ]]; then
    local coverage_suite=system
    if [[ $COMPOSE_PROJECT_NAME == ucap-access-* ]]; then coverage_suite=access; fi
    python3 -I -B tests/runtime_coverage.py "${UCAP_RESULTS:?}/runtime-coverage-$coverage_suite-before-rotation.json" before-rotation
  fi
  dc stop worker
  if diagnosis=$(bash scripts/diagnose.sh); then echo "FAIL stopped worker reported healthy"; exit 1; fi
  [[ $diagnosis == *"worker unavailable"* && $diagnosis == *"health ok"* ]]
  echo "PASS diagnostics distinguish a stopped worker from API liveness"
  count=$(sql "SELECT count(*) FROM evidence_objects WHERE state='verified'")
  request 200 POST "$path" "$start" "$bearer"
  # Simulate a receipt produced by the earlier contract without rewriting it on replay.
  sql "UPDATE rotation_events SET command=(command-'version')||jsonb_build_object('expectedVersion',command->'version')
    WHERE request_key='$key' AND command ? 'version'"
  request 200 POST "$path" "$start" "$bearer"
  [[ $(field replayed) == True ]]
  [[ $(sql "SELECT count(*) FROM rotation_events WHERE request_key='$key' AND command ? 'expectedVersion'") == 1 ]]
  request 409 POST "$path" "${start/123/124}" "$bearer"
  local remaining=$count total=$count retained=0
  if [[ $COMPOSE_PROJECT_NAME == ucap-access-* ]]; then
    [[ $count == 0 ]]
    key=$(cat /proc/sys/kernel/random/uuid)
    request 200 POST "assets/$asset/assessments" '' "$bearer"
    local assessment
    assessment=$(field id)
    dc run --rm --no-deps -T worker node --input-type=module - \
      "$(sql "SELECT organization_id FROM users WHERE id='$actor'")" "$asset" "$actor" "$assessment" \
      "$(sql "SELECT snapshot_digest FROM assessments WHERE id='$assessment'")" < tests/rotation-writer.mjs
    remaining=2
    total=11
    retained=1
    count=10
  else
    dc run --rm --no-deps -T worker node --input-type=module -e '
    import {advanceRotation} from "./apps/worker/dist/rotation.js";
    import {createPool} from "@ucap/core";
    const pool=createPool(); await advanceRotation(pool); await pool.end()'
  fi
  key=$(cat /proc/sys/kernel/random/uuid)
  request 409 POST "$path" '{"action":"cancel","target":2,"version":1,"ticket":"ROT-123"}' "$bearer"
  request 200 POST "$path" '{"action":"cancel","target":2,"version":2,"ticket":"ROT-123"}' "$bearer"
  dc start worker
  request 200 GET "$path" '' "$bearer"
  [[ $(field activeVersion) == 2 && $(field remaining) == "$remaining" && $(field retained) == "$retained" ]]
  source tests/restore.sh
  restore_case
  base="http://$(dc port api 3000)/v1"
  if [[ -n ${goodEvidence-} ]]; then
    (( count > 0 ))
    # Synthetic installation only. Exercise loss and restoration of a historical mount.
    [[ $COMPOSE_PROJECT_NAME == ucap-ci-* ]]
    dc run --rm --no-deps -T provision node -e 'require("node:fs").renameSync("/run/keys/local.1.key","/run/keys/held")'
    request 409 GET "evidence/$goodEvidence" '' "$bearer"
    key=$(cat /proc/sys/kernel/random/uuid)
    request 200 POST "$path" '{"action":"resume","target":2,"version":3,"ticket":"ROT-123"}' "$bearer"
    for _ in {1..20}; do
      sleep 1
      request 200 GET "$path" '' "$bearer"
      [[ $(field latest) == *failed* ]] && break
    done
    [[ $(field latest) == *failed* && $(field remaining) == "$count" ]]
    dc run --rm --no-deps -T provision node -e 'require("node:fs").renameSync("/run/keys/held","/run/keys/local.1.key")'
    echo 'PASS missing historical key blocks reads and stops rewrap'
    request 200 GET "evidence/$goodEvidence" '' "$bearer"
  fi
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 GET "$path" '' "$bearer"
  local version
  version=$(python3 -c 'import json,sys;print(json.load(sys.stdin)["latest"]["version"])' <<<"$result")
  request 200 POST "$path" "$(printf '{"action":"resume","target":2,"version":%s,"ticket":"ROT-123"}' "$version")" "$bearer"
  for _ in {1..30}; do
    sleep 1
    request 200 GET "$path" '' "$bearer"
    [[ $(field latest) == *completed* ]] && break
  done
  python3 -c 'import json,sys
r=json.load(sys.stdin)
assert r["remaining"]==0 and r["activeVersion"]==2
expected=["completed","running"]+(["failed","running"] if sys.argv[1] else [])+["canceled","running","queued"]
assert [e["state"] for e in r["events"]]==expected
assert "fingerprint" not in str(r)' "${goodEvidence-}" <<<"$result"
  [[ $(sql "SELECT count(*) FROM evidence_objects WHERE state='verified' AND key_version=2") == "$total" ]]
  [[ $(sql "SELECT count(*) FROM evidence_audit WHERE event='rewrapped' AND key_version=2") == "$count" ]]
  if [[ -n ${goodEvidence-} ]]; then request 200 GET "evidence/$goodEvidence" '' "$bearer"; fi
  echo "PASS rotation staging, replay, activation, cancellation, restart, resume and audit ($total verified objects)"
}
