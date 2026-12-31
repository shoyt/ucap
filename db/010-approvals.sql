-- A historical sign-off on a particular report. No release or risk override.
INSERT INTO permissions VALUES ('assessment.approve',true);
CREATE TABLE assessment_approvals (
  assessment_id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  reviewer_id uuid NOT NULL,
  request_key uuid NOT NULL,
  correlation_id uuid NOT NULL,
  job_version integer NOT NULL,
  ticket text NOT NULL CHECK(ticket COLLATE "C" ~ '^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}$'),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(reviewer_id,request_key),
  FOREIGN KEY(organization_id,assessment_id) REFERENCES assessments(organization_id,id),
  FOREIGN KEY(organization_id,reviewer_id) REFERENCES users(organization_id,id),
  FOREIGN KEY(assessment_id,evidence_id) REFERENCES evidence_objects(assessment_id,id)
);
GRANT SELECT ON assessment_approvals TO ucap_api;

CREATE FUNCTION approve_assessment(sid uuid, target uuid, evidence uuid, expected integer,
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

  SELECT * INTO prior FROM public.assessment_approvals WHERE reviewer_id=reviewer AND request_key=request_id;
  IF FOUND THEN
    IF (prior.assessment_id,prior.job_version,prior.ticket,prior.evidence_id)
      IS DISTINCT FROM (target,expected,reference,evidence) THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN;
  END IF;
  IF NOT EXISTS(SELECT FROM public.jobs j JOIN public.reports r ON r.assessment_id=j.id
    JOIN public.evidence_objects e ON e.id=r.evidence_id
    WHERE j.id=target AND j.organization_id=org AND j.status='completed' AND j.version=expected
      AND r.evidence_id=evidence AND e.state='verified' AND r.collected_at>=clock_timestamp()-interval '1 day'
      AND jsonb_array_length(r.outcomes)=2 AND NOT EXISTS(
        SELECT FROM jsonb_array_elements(r.outcomes) f WHERE f->>'state' IS DISTINCT FROM 'verified'))
    THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;
  INSERT INTO public.assessment_approvals(assessment_id,organization_id,evidence_id,reviewer_id,
    request_key,correlation_id,job_version,ticket)
    VALUES(target,org,evidence,reviewer,request_id,correlation,expected,reference);
END;
$$;
REVOKE ALL ON FUNCTION approve_assessment(uuid,uuid,uuid,integer,text,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION approve_assessment(uuid,uuid,uuid,integer,text,uuid,uuid) TO ucap_api;
