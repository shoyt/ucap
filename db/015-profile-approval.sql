-- Preserve the original checksummed approval migration. Derive the complete
-- report control set from the stored versioned profile, not a fixture count.
CREATE FUNCTION profile_outcomes_approvable(selected text, outcomes jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  required_count bigint;
BEGIN
  IF jsonb_typeof(outcomes) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  SELECT count(*) INTO required_count FROM public.profile_rules WHERE profile=selected;
  IF required_count=0 OR jsonb_array_length(outcomes)<>required_count THEN RETURN false; END IF;
  RETURN NOT EXISTS (
    SELECT FROM public.profile_rules p WHERE p.profile=selected
      AND (SELECT count(*) FROM jsonb_array_elements(outcomes) f
        WHERE f->>'controlId'=p.control_id AND f->>'procedure'=p.procedure_id
          AND f->'weight'=to_jsonb(p.weight) AND f->'mandatory'=to_jsonb(p.mandatory)
          AND f->'critical'=to_jsonb(p.critical)
          AND f->>'state' IN ('verified','failed','unsupported','insufficient')
          AND (NOT p.mandatory OR f->>'state'='verified')
          AND (NOT p.critical OR f->>'state'<>'failed'))<>1
  );
END;
$$;
REVOKE ALL ON FUNCTION profile_outcomes_approvable(text,jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION approve_assessment(sid uuid, target uuid, evidence uuid, expected integer,
  reference text, request_id uuid, correlation uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  org uuid;
  reviewer uuid;
  asset uuid;
  prior public.assessment_approvals%ROWTYPE;
BEGIN
  SELECT organization_id INTO org FROM public.sessions WHERE id=sid;
  IF org IS NULL THEN RAISE insufficient_privilege; END IF;
  -- Serialize the final authorization check with team, role and user edits.
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text,812));
  SELECT u.id,a.asset_id INTO reviewer,asset
    FROM public.sessions s JOIN public.users u ON u.id=s.user_id AND u.organization_id=s.organization_id
    JOIN public.assessments a ON a.organization_id=s.organization_id
    WHERE s.id=sid AND a.id=target AND u.id<>a.requested_by AND u.provider='local'
      AND NOT s.service AND NOT u.disabled AND s.revoked_at IS NULL
      AND s.expires_at>clock_timestamp() AND s.credential_generation=u.credential_generation;
  IF NOT FOUND OR (SELECT count(DISTINCT p.permission) FROM public.effective_grants g
    JOIN public.role_permissions p ON p.role_id=g.role_id
    WHERE g.organization_id=org AND g.user_id=reviewer AND (g.asset_id IS NULL OR g.asset_id=asset)
      AND p.permission IN ('assessment.read','assessment.approve','evidence.read'))<>3
    THEN RAISE insufficient_privilege; END IF;

  -- Confirm the stored report covers the exact immutable profile and current evidence.
  -- The API independently verifies the encrypted object, current pin and gate before
  -- calling this routine. Lock evidence state against concurrent quarantine.
  PERFORM 1 FROM public.jobs j
    JOIN public.assessments a ON a.id=j.id AND a.organization_id=j.organization_id
    JOIN public.reports r ON r.assessment_id=j.id
    JOIN public.evidence_objects e ON e.id=r.evidence_id
    WHERE j.id=target AND j.organization_id=org AND j.status='completed' AND j.version=expected
      AND r.evidence_id=evidence AND e.state='verified' AND r.collected_at>=clock_timestamp()-interval '1 day'
      AND r.manifest->>'profile'=a.profile AND r.manifest->>'snapshotDigest'=a.snapshot_digest
      AND r.manifest->>'assessmentId'=a.id::text AND r.manifest->>'assetId'=a.asset_id::text
      AND public.profile_outcomes_approvable(a.profile,r.outcomes)
    FOR SHARE OF e;
  IF NOT FOUND THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;

  SELECT * INTO prior FROM public.assessment_approvals WHERE reviewer_id=reviewer AND request_key=request_id;
  IF FOUND THEN
    IF (prior.assessment_id,prior.job_version,prior.ticket,prior.evidence_id)
      IS DISTINCT FROM (target,expected,reference,evidence) THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN;
  END IF;
  INSERT INTO public.assessment_approvals(assessment_id,organization_id,evidence_id,reviewer_id,
    request_key,correlation_id,job_version,ticket)
    VALUES(target,org,evidence,reviewer,request_id,correlation,expected,reference);
END;
$$;
