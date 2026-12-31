# Sourced only after recovery in the disposable system suite. Age the report
# metadata, leaving its evidence bytes and the separately registered revision intact.
ai_drift() {
  local key result renewed expired
  [[ $COMPOSE_PROJECT_NAME =~ ^ucap-ci-[0-9a-f-]{36}$ ]]
  sql "UPDATE reports SET collected_at=now()-interval '2 days' WHERE assessment_id='$aiGood'"
  request 200 GET "assessments/$aiGood" '' "$token"
  expired=$result
  # Request another assessment only when the API actually reports expiry.
  python3 -I -B -c 'import json,sys
r=json.load(sys.stdin)["report"]
assert r["gate"]=="blocked" and len(r["findings"])==3
assert all(f["state"]=="stale" for f in r["findings"])' <<<"$expired"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "assets/$aiGoodAsset/assessments" '' "$token"
  renewed=$(field id)
  unset key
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
  echo 'PASS AI expiry triggered reassessment, preserved evidence and distinguished the changed configuration'
}
