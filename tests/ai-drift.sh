# Sourced only after recovery in the disposable system suite. Age the report
# metadata, leaving its evidence bytes and the separately registered revision intact.
ai_drift() {
  local key result renewed expired
  [[ $COMPOSE_PROJECT_NAME =~ ^ucap-ci-[0-9a-f-]{36}$ ]]
  local role bot bearer port pin
  port=${base#http://127.0.0.1:}
  port=${port%/v1}
  pin=$(sql "SELECT snapshot_digest FROM assets WHERE id='$aiGoodAsset'")
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST admin/roles '{"name":"Scheduled AI checks","permissions":["asset.read","assessment.read","evidence.read","assessment.start"]}' "$token"
  role=$(field id)
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST admin/service-accounts "$(printf '{"username":"ai-scheduler","grants":[{"roleId":"%s","assetId":"%s"}]}' "$role" "$aiGoodAsset")" "$token"
  bot=$(field id)
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "admin/service-accounts/$bot/credentials" '{"days":1,"version":1}' "$token"
  bearer=$(field token)
  unset key
  tick() {
    UCAP_PORT="$port" python3 -I -B scripts/reassess.py "$@" <<<"$bearer"
  }
  result=$(tick "$aiGoodAsset" "$pin" --expired "$aiGood")
  [[ $(field action) == skipped ]]
  if tick "$aiAsset" "$pin" --every-hours 24 2>/dev/null; then echo 'FAIL crossed asset scope'; exit 1; fi
  result=$(tick "$aiGoodAsset" "$pin" --every-hours 24)
  local scheduled
  scheduled=$(field assessmentId)
  bash scripts/assess.sh
  request 200 GET "assessments/$scheduled" '' "$token"
  [[ $(field status) == completed ]]
  sql "UPDATE reports SET collected_at=now()-interval '2 days' WHERE assessment_id='$aiGood'"
  request 200 GET "assessments/$aiGood" '' "$token"
  expired=$result
  # Request another assessment only when the API actually reports expiry.
  python3 -I -B -c 'import json,sys
r=json.load(sys.stdin)["report"]
assert r["gate"]=="blocked" and len(r["findings"])==3
assert all(f["state"]=="stale" for f in r["findings"])' <<<"$expired"
  result=$(tick "$aiGoodAsset" "$pin" --expired "$aiGood")
  renewed=$(field assessmentId)
  [[ $renewed != "$scheduled" && $(tick "$aiGoodAsset" "$pin" --expired "$aiGood") == "$result" ]]
  bash scripts/assess.sh
  request 200 GET "assessments/$renewed" '' "$token"
  local fresh=$result
  request 200 GET "assessments/$aiGood" '' "$token"
  [[ $result == "$expired" ]]
  request 200 GET "evidence/$aiGoodEvidence" '' "$token"
  python3 -I -B - "$UCAP_RESULTS" "$expired" "$fresh" "$result" <<'PY'
import json, pathlib, sys
folder = pathlib.Path(sys.argv[1])
original = json.loads((folder/"ai-good.json").read_text())
changed = json.loads((folder/"ai-bad.json").read_text())["assessment"]
expired, fresh, evidence = map(json.loads, sys.argv[2:])
assert original["evidence"] == evidence
prior = original["assessment"]
assert prior["assessmentId"] == expired["assessmentId"] != fresh["assessmentId"]
assert prior["assetId"] == fresh["assetId"] != changed["assetId"]
assert prior["report"]["manifest"] == expired["report"]["manifest"]
assert fresh["report"]["evidenceId"] != evidence["evidenceId"]
def summary(job):
    report = job["report"]
    return dict(assessment=job["assessmentId"], asset=job["assetId"], evidence=report["evidenceId"],
                digest=report["manifest"]["snapshotDigest"], gate=report["gate"],
                states={f["controlId"]:f["state"] for f in report["findings"]})
trace = dict(original=summary(prior), expired=summary(expired), reassessed=summary(fresh),
             separatelyAuthorizedVariant=summary(changed))
assert trace["original"]["digest"] == trace["reassessed"]["digest"] != trace["separatelyAuthorizedVariant"]["digest"]
for row, expected in zip(trace.values(),["verified","stale","verified","failed"],strict=True):
    assert row["states"] == {key:expected for key in ("AI-01","AI-02","AI-03")}
    assert row["gate"] == ("pass" if expected=="verified" else "blocked")
(folder/"ai-drift.json").write_text(json.dumps(trace,indent=2)+"\n")
PY
  # Drive the real API through a lost acknowledgement, a new process-state
  # read, and coalesced missed intervals. Only the two unique jobs may exist.
  local persistent_before persistent_after
  persistent_before=$(sql "SELECT count(*) FROM assessments WHERE requested_by='$bot'")
  UCAP_PORT="$port" python3 -I -B tests/persistent-schedule.py "$aiGoodAsset" "$pin" <<<"$bearer" > "$UCAP_RESULTS/persistent-schedule.json"
  persistent_after=$(sql "SELECT count(*) FROM assessments WHERE requested_by='$bot'")
  [[ $((persistent_after - persistent_before)) == 2 ]]
  bash scripts/assess.sh
  bash scripts/assess.sh
  [[ $(sql "SELECT count(*) FROM assessments a JOIN jobs j ON j.id=a.id WHERE a.requested_by='$bot' AND j.status<>'completed'") == 0 ]]
  echo 'PASS persistent schedule lost acknowledgement, restart, coalesced missed intervals and exactly two completed jobs'
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "admin/service-accounts/$bot/revocations" '{"version":2}' "$token"
  unset key
  if tick "$aiGoodAsset" "$pin" --every-hours 24 2>/dev/null; then echo 'FAIL revoked scheduler'; exit 1; fi
  unset -f tick
  echo 'PASS timer, fresh skip, expiry replay, cross-asset denial and credential revocation'
  echo 'PASS AI expiry triggered reassessment, preserved evidence and distinguished the changed configuration'
}
