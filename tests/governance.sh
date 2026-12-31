# Sourced by tests/system.sh only, after the disposable fixture assessments.
# Both actors already have scoped report access. No governance authority is implicit.
governance_cases() {
  local key result first work critical open submit accept close
  work="assessments/$bad/findings/LOCAL-02/governance"
  critical="assessments/$bad/findings/LOCAL-01/governance"
  open='{"action":"open","expectedVersion":0,"ticket":"FIX-42","justification":"Synchronize the synthetic dependency pins.","days":14}'
  submit='{"action":"submit","expectedVersion":1,"ticket":"FIX-42","justification":"Updated pins are ready for independent review."}'
  accept='{"action":"accept","expectedVersion":0,"ticket":"RISK-81","justification":"Synthetic exposure is limited to the isolated fixture.","days":7}'
  close='{"action":"close","expectedVersion":2,"ticket":"FIX-42","justification":"Reviewed the synthetic ticket and change record."}'

  request 401 GET "$work"
  request 404 GET "$work" '' "$otherToken"
  request 403 GET "$work" '' "$reviewToken"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 403 POST "$work" "$accept" "$reviewToken"
  request 403 POST "$work" "$open" "$token"
  # Fixture-only grants exercise separation even when accounts hold all three permissions.
  sql "INSERT INTO roles(organization_id,name) SELECT organization_id,'Governors' FROM users WHERE id='$before';
    INSERT INTO role_permissions SELECT id,unnest(ARRAY['risk.accept','remediation.manage','remediation.review'])
      FROM roles WHERE name='Governors';
    INSERT INTO role_grants SELECT u.organization_id,u.id,r.id,'$badAsset' FROM users u
      JOIN roles r ON r.organization_id=u.organization_id WHERE r.name='Governors' AND u.id IN ('$before','$reviewer')"
  request 403 POST "$work" "$accept" "$token"
  request 403 POST "$critical" "$accept" "$reviewToken"
  request 403 POST "assessments/$good/findings/LOCAL-02/governance" "$accept" "$reviewToken"
  request 404 POST "${work/LOCAL-02/LOCAL-99}" "$open" "$token"
  request 400 POST "$work" "${accept/:7\}/:31\}}" "$reviewToken"
  request 400 POST "$work" '{"action":"accept","expectedVersion":0,"ticket":"RISK-81","justification":"Missing expiration."}' "$reviewToken"
  request 400 POST "$work" "${open/Synchronize the synthetic dependency pins./   }" "$token"
  request 200 POST "$work" "$open" "$token"
  first=$(field id)
  request 200 POST "$work" "$open" "$token"
  [[ $(field replayed) == True && $(field id) == "$first" ]]
  request 409 POST "$work" "${open/FIX-42/FIX-43}" "$token"
  [[ $(field code) == IDEMPOTENCY_CONFLICT ]]
  key=$(cat /proc/sys/kernel/random/uuid)
  request 409 POST "$work" "$open" "$token"
  request 403 POST "$work" "${close/:2,/:1,}" "$reviewToken"
  request 200 POST "$work" "$submit" "$token"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 403 POST "$work" "$close" "$token"
  request 200 POST "$work" "${close/close/return}" "$reviewToken"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "$work" "${submit/:1,/:3,}" "$token"
  unset key
  request 200 GET "$work" '' "$reviewToken"
  [[ $(field ownerId) == "$before" && $(field remediationStatus) == submitted && $(field version) == 4 ]]
  echo 'PASS governance permissions, critical risk denial, validation, replay, version conflict, submission, independent return and resubmission'
}

governance_after_browser() {
  local key result work accept
  work="assessments/$bad/findings/LOCAL-02/governance"
  request 200 GET "$work" '' "$reviewToken"
  python3 -c 'import json,sys
r=json.load(sys.stdin)
assert r["riskStatus"]=="active" and r["remediationStatus"]=="closed"
assert [e["action"] for e in r["events"]]==["open","submit","return","submit","accept","close"]
assert all(e["actorId"]==sys.argv[1] for e in r["events"][-2:])
assert r["events"][-2]["ticket"]=="RISK-81" and r["expiresAt"] and r["dueAt"]' "$reviewer" <<<"$result"
  request 200 GET "assessments/$bad" '' "$reviewToken"
  python3 -c 'import json,sys
r=json.load(sys.stdin)["report"]
assert r["score"]==0 and r["gate"]=="blocked" and all(f["state"]=="failed" for f in r["findings"])' <<<"$result"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "$work" '{"action":"revoke","expectedVersion":6,"ticket":"RISK-81","justification":"Temporary mitigation ended."}' "$reviewToken"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "$work" '{"action":"reopen","expectedVersion":7,"ticket":"FIX-43","justification":"More work is needed on the fixture.","days":2}' "$token"
  unset key
  request 200 GET "$work" '' "$reviewToken"
  [[ $(field riskStatus) == revoked && $(field remediationStatus) == open ]]
  accept='{"action":"accept","expectedVersion":8,"ticket":"RISK-82","justification":"Synthetic isolation remains in place.","days":1}'
  key=$(cat /proc/sys/kernel/random/uuid)
  request 200 POST "$work" "$accept" "$reviewToken"
  # Age a disposable decision to exercise server-side expiration without waiting a day.
  sql "UPDATE finding_events SET occurred_at=now()-interval '2 days',deadline=now()-interval '1 day'
    WHERE assessment_id='$bad' AND version=9"
  unset key
  request 200 GET "$work" '' "$reviewToken"
  [[ $(field riskStatus) == expired && $(field version) == 9 ]]
  sql "UPDATE reports SET collected_at=now()-interval '2 days' WHERE assessment_id='$bad'"
  key=$(cat /proc/sys/kernel/random/uuid)
  request 409 POST "$work" "${accept/:8,/:9,}" "$reviewToken"
  [[ $(field code) == FINDING_NOT_CURRENT ]]
  sql "DELETE FROM role_grants WHERE user_id='$reviewer' AND role_id IN (SELECT id FROM roles WHERE name='Governors')"
  request 403 GET "$work" '' "$reviewToken"
  [[ $(sql "SELECT count(*) FROM finding_events WHERE assessment_id='$bad'") == 9 ]]
  echo 'PASS risk acceptance and independent closure preserve score, gate and findings; revoke, reopen, expiry, stale denial and live permission removal'
}
