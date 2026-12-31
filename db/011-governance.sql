-- A per-finding event stream. Runtime roles can only append through govern_finding.
INSERT INTO permissions VALUES ('risk.accept',true),('remediation.manage',true),('remediation.review',true);

CREATE TABLE finding_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  assessment_id uuid NOT NULL,
  evidence_id uuid NOT NULL,
  control_id text NOT NULL,
  version integer NOT NULL CHECK(version>0),
  actor_id uuid NOT NULL,
  request_key uuid NOT NULL,
  correlation_id uuid NOT NULL,
  action text NOT NULL CHECK(action IN ('open','submit','return','close','reopen','accept','revoke')),
  ticket text NOT NULL CHECK(ticket COLLATE "C" ~ '^[A-Z][A-Z0-9]{1,15}-[1-9][0-9]{0,11}$'),
  justification text NOT NULL CHECK(length(btrim(justification)) BETWEEN 10 AND 500),
  occurred_at timestamptz NOT NULL,
  days integer,
  deadline timestamptz,
  CHECK(CASE WHEN action IN ('accept','open','reopen') THEN
    days IS NOT NULL AND days BETWEEN 1 AND 30 AND deadline IS NOT NULL AND deadline>occurred_at
    ELSE days IS NULL AND deadline IS NULL END),
  UNIQUE(assessment_id,control_id,version),
  UNIQUE(actor_id,request_key),
  FOREIGN KEY(organization_id,assessment_id) REFERENCES assessments(organization_id,id),
  FOREIGN KEY(organization_id,actor_id) REFERENCES users(organization_id,id),
  FOREIGN KEY(assessment_id,evidence_id) REFERENCES evidence_objects(assessment_id,id)
);

-- Derive eligibility in one place for both the browser and the write transaction.
CREATE FUNCTION finding_governance(sid uuid, target uuid, control text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  org uuid;
  actor uuid;
  requester uuid;
  asset uuid;
  evidence uuid;
  rights text[];
  permitted text[] := '{}';
  risk public.finding_events%ROWTYPE;
  work public.finding_events%ROWTYPE;
  owner_event public.finding_events%ROWTYPE;
  independent boolean;
  current_evidence boolean;
  critical_failure boolean;
  history jsonb;
  risk_status text := 'none';
  work_status text := 'none';
BEGIN
  SELECT u.organization_id,u.id,a.requested_by,a.asset_id,r.evidence_id,
    e.state='verified' AND r.collected_at>=clock_timestamp()-interval '1 day',
    (f->>'critical')::boolean
    INTO org,actor,requester,asset,evidence,current_evidence,critical_failure
    FROM public.sessions s JOIN public.users u ON u.id=s.user_id AND u.organization_id=s.organization_id
    JOIN public.assessments a ON a.organization_id=u.organization_id
    JOIN public.jobs j ON j.id=a.id
    JOIN public.reports r ON r.assessment_id=a.id
    JOIN public.evidence_objects e ON e.id=r.evidence_id
    CROSS JOIN LATERAL jsonb_array_elements(r.outcomes) f
    WHERE s.id=sid AND a.id=target AND j.status='completed'
      AND f->>'controlId'=control AND f->>'state'='failed'
      AND u.provider='local' AND NOT u.disabled AND NOT s.service AND s.revoked_at IS NULL
      AND s.expires_at>clock_timestamp() AND s.credential_generation=u.credential_generation;
  IF NOT FOUND THEN RAISE no_data_found; END IF;

  SELECT coalesce(array_agg(DISTINCT p.permission),'{}') INTO rights
    FROM public.effective_grants g JOIN public.role_permissions p ON p.role_id=g.role_id
    WHERE g.organization_id=org AND g.user_id=actor AND (g.asset_id IS NULL OR g.asset_id=asset);
  IF NOT (rights @> ARRAY['assessment.read','evidence.read'] AND
          rights && ARRAY['risk.accept','remediation.manage','remediation.review'])
    THEN RAISE insufficient_privilege; END IF;

  SELECT * INTO risk FROM public.finding_events WHERE assessment_id=target AND control_id=control
    AND action IN ('accept','revoke') ORDER BY version DESC LIMIT 1;
  IF risk.action='accept' THEN
    risk_status := CASE WHEN risk.deadline>clock_timestamp() THEN 'active' ELSE 'expired' END;
  ELSIF risk.action='revoke' THEN risk_status := 'revoked'; END IF;

  SELECT * INTO work FROM public.finding_events WHERE assessment_id=target AND control_id=control
    AND action NOT IN ('accept','revoke') ORDER BY version DESC LIMIT 1;
  SELECT * INTO owner_event FROM public.finding_events WHERE assessment_id=target AND control_id=control
    AND action IN ('open','reopen') ORDER BY version DESC LIMIT 1;
  IF work.id IS NOT NULL THEN
    work_status := CASE work.action WHEN 'submit' THEN 'submitted' WHEN 'close' THEN 'closed' ELSE 'open' END;
  END IF;
  independent := actor<>requester AND NOT EXISTS(
    SELECT FROM public.finding_events WHERE assessment_id=target AND control_id=control
      AND actor_id=actor AND action IN ('open','reopen','submit'));

  IF 'risk.accept'=ANY(rights) THEN
    IF risk_status='active' THEN permitted := array_append(permitted,'revoke');
    ELSIF independent AND current_evidence AND critical_failure IS FALSE THEN
      permitted := array_append(permitted,'accept');
    END IF;
  END IF;
  IF 'remediation.manage'=ANY(rights) THEN
    IF work_status='none' THEN permitted := array_append(permitted,'open');
    ELSIF work_status='closed' THEN permitted := array_append(permitted,'reopen');
    ELSIF work_status='open' THEN permitted := array_append(permitted,'submit'); END IF;
  END IF;
  IF 'remediation.review'=ANY(rights) AND independent AND work_status='submitted' THEN
    permitted := permitted || ARRAY['return','close'];
  END IF;

  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id',id,'action',action,'actorId',actor_id,'version',version,'ticket',ticket,
    'justification',justification,'occurredAt',occurred_at,'deadline',deadline,
    'correlationId',correlation_id) ORDER BY version),'[]') INTO history
    FROM public.finding_events WHERE assessment_id=target AND control_id=control;
  RETURN jsonb_build_object('assessmentId',target,'assetId',asset,'controlId',control,
    'evidenceId',evidence,'version',jsonb_array_length(history),'actions',permitted,
    'riskStatus',risk_status,'expiresAt',risk.deadline,'remediationStatus',work_status,
    'ownerId',owner_event.actor_id,'dueAt',owner_event.deadline,'events',history);
END;
$$;

CREATE FUNCTION govern_finding(sid uuid, target uuid, control text, request_id uuid, correlation uuid, data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  org uuid;
  actor uuid;
  context jsonb;
  prior public.finding_events%ROWTYPE;
  event_id uuid;
  expected integer := (data->>'expectedVersion')::integer;
  operation text := data->>'action';
  duration integer := (data->>'days')::integer;
  recorded timestamptz;
BEGIN
  SELECT organization_id,user_id INTO org,actor FROM public.sessions WHERE id=sid;
  IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
  -- Same lock as access changes. Re-read current grants after acquisition.
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text,812));
  context := public.finding_governance(sid,target,control);
  SELECT * INTO prior FROM public.finding_events WHERE actor_id=actor AND request_key=request_id;
  IF FOUND THEN
    IF (prior.assessment_id,prior.control_id,prior.version,prior.action,prior.ticket,prior.justification,prior.days)
      IS DISTINCT FROM (target,control,expected+1,operation,data->>'ticket',data->>'justification',duration)
      THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',prior.id,'version',prior.version,'replayed',true);
  END IF;
  IF expected IS DISTINCT FROM (context->>'version')::integer THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;
  IF NOT ((context->'actions') ? operation) THEN RAISE insufficient_privilege; END IF;
  recorded := clock_timestamp();
  INSERT INTO public.finding_events(organization_id,assessment_id,evidence_id,control_id,version,
    actor_id,request_key,correlation_id,action,ticket,justification,occurred_at,days,deadline)
    VALUES(org,target,(context->>'evidenceId')::uuid,control,expected+1,actor,request_id,correlation,
      operation,data->>'ticket',data->>'justification',recorded,duration,recorded+duration*interval '24 hours')
    RETURNING id INTO event_id;
  RETURN jsonb_build_object('id',event_id,'version',expected+1,'replayed',false);
END;
$$;
REVOKE ALL ON FUNCTION finding_governance(uuid,uuid,text), govern_finding(uuid,uuid,text,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finding_governance(uuid,uuid,text), govern_finding(uuid,uuid,text,uuid,uuid,jsonb) TO ucap_api;
