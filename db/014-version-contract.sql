-- Forward-only public contract change. Earlier applied migrations and audit receipts stay intact.
-- Only historical stored commands are normalized for replay comparison; API input uses version.
CREATE FUNCTION normalize_legacy_version_record(data jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE STRICT SET search_path=pg_catalog,pg_temp AS $$
  SELECT CASE WHEN data ? 'expectedVersion' AND NOT (data ? 'version')
    THEN (data - 'expectedVersion') || jsonb_build_object('version',data->'expectedVersion')
    ELSE data END
$$;
REVOKE ALL ON FUNCTION normalize_legacy_version_record(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION apply_access_change(sid uuid, request_id uuid, correlation uuid,
  op text, requested uuid, data jsonb, salt bytea, verifier bytea, credential bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  operator_id uuid;
  org uuid;
  target_id uuid := coalesce(requested,gen_random_uuid());
  previous public.access_changes%ROWTYPE;
  current_version integer;
  supplied_version integer := (data->>'version')::integer;
  kind text;
  label text := data->>'name';
  grant_item jsonb;
  role_ref uuid;
  asset_ref uuid;
  expiry timestamptz;
  inactive boolean;
BEGIN
  SELECT u.organization_id INTO org FROM public.users u WHERE u.id=public.access_operator(sid);
  IF org IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text, 812));
  operator_id := public.access_operator(sid);
  IF operator_id IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO previous FROM public.access_changes WHERE actor=operator_id AND request_key=request_id;
  IF FOUND THEN
    IF previous.action<>op OR public.normalize_legacy_version_record(previous.details) IS DISTINCT FROM data OR (requested IS NOT NULL AND previous.target<>requested)
      THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',previous.target,'version',previous.result_version,'replayed',true);
  END IF;

  IF op IN ('adminCreateRole','adminSetRole') THEN
    IF lower(label)='administrator' THEN RAISE insufficient_privilege; END IF;
    IF op='adminCreateRole' THEN
      IF (SELECT count(*) FROM public.roles WHERE organization_id=org)>=500
        THEN RAISE EXCEPTION 'CONSOLE_LIMIT'; END IF;
      INSERT INTO public.roles(id,organization_id,name) VALUES(target_id,org,label);
      current_version := 1;
    ELSE
      SELECT access_version INTO current_version FROM public.roles WHERE id=target_id AND organization_id=org FOR UPDATE;
      IF NOT FOUND THEN RAISE no_data_found; END IF;
      IF EXISTS(SELECT FROM public.role_permissions WHERE role_id=target_id AND permission='access.manage')
        OR EXISTS(SELECT FROM public.role_grants WHERE role_id=target_id AND user_id=operator_id)
        THEN RAISE insufficient_privilege; END IF;
      IF current_version IS DISTINCT FROM supplied_version THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
      UPDATE public.roles SET name=label,access_version=access_version+1 WHERE id=target_id
        RETURNING access_version INTO current_version;
      DELETE FROM public.role_permissions WHERE role_id=target_id;
    END IF;
    IF EXISTS(SELECT FROM jsonb_array_elements_text(data->'permissions') p(code)
        WHERE NOT EXISTS(SELECT FROM public.permissions c WHERE c.code=p.code AND c.delegable))
      THEN RAISE insufficient_privilege; END IF;
    INSERT INTO public.role_permissions(role_id,permission)
      SELECT target_id,jsonb_array_elements_text(data->'permissions');
  ELSE
    IF target_id=operator_id THEN RAISE insufficient_privilege; END IF;
    IF op IN ('adminCreateUser','adminCreateService') THEN
      IF (SELECT count(*) FROM public.users WHERE organization_id=org)>=500
        THEN RAISE EXCEPTION 'CONSOLE_LIMIT'; END IF;
      kind := CASE WHEN op='adminCreateService' THEN 'service' ELSE 'local' END;
      INSERT INTO public.users(id,organization_id,username,provider,password_profile,password_hash,password_salt)
        VALUES(target_id,org,data->>'username',kind,CASE WHEN kind='local' THEN 'argon2id-v1' END,verifier,salt);
      current_version := 1;
    ELSE
      SELECT provider,access_version,disabled INTO kind,current_version,inactive FROM public.users
        WHERE organization_id=org AND id=target_id FOR UPDATE;
      IF NOT FOUND OR (kind='service')<>(op IN ('adminSetService','adminRotate','adminRevoke'))
        THEN RAISE no_data_found; END IF;
      IF EXISTS(SELECT FROM public.role_grants g JOIN public.role_permissions p ON p.role_id=g.role_id
        WHERE g.user_id=target_id AND p.permission='access.manage') THEN RAISE insufficient_privilege; END IF;
      IF current_version IS DISTINCT FROM supplied_version THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
      IF op='adminRotate' AND inactive THEN RAISE EXCEPTION 'ACCOUNT_DISABLED'; END IF;
      IF op NOT IN ('adminSetUser','adminSetService','adminRotate','adminRevoke')
        THEN RAISE insufficient_privilege; END IF;
      UPDATE public.users SET disabled=coalesce((data->>'disabled')::boolean,disabled),
        credential_generation=credential_generation+1,access_version=access_version+1
        WHERE id=target_id RETURNING access_version INTO current_version;
      UPDATE public.sessions SET revoked_at=clock_timestamp() WHERE user_id=target_id AND revoked_at IS NULL;
    END IF;
    IF op IN ('adminRotate','adminRevoke') THEN
      IF op='adminRotate' THEN
        IF NOT EXISTS(SELECT FROM public.role_grants WHERE user_id=target_id AND asset_id IS NOT NULL)
          THEN RAISE EXCEPTION 'SCOPE_REQUIRED'; END IF;
        INSERT INTO public.sessions(organization_id,user_id,token_digest,service,credential_generation,expires_at)
          SELECT org,id,credential,true,credential_generation,now()+make_interval(days=>(data->>'days')::integer)
          FROM public.users WHERE id=target_id RETURNING expires_at INTO expiry;
      END IF;
    ELSE
      DELETE FROM public.role_grants WHERE user_id=target_id;
      FOR grant_item IN SELECT jsonb_array_elements(data->'grants') LOOP
        role_ref := (grant_item->>'roleId')::uuid;
        asset_ref := (grant_item->>'assetId')::uuid;
        IF NOT EXISTS(SELECT FROM public.roles WHERE id=role_ref AND organization_id=org)
          OR (asset_ref IS NOT NULL AND NOT EXISTS(SELECT FROM public.assets WHERE id=asset_ref AND organization_id=org))
          THEN RAISE no_data_found; END IF;
        IF (kind='service' AND asset_ref IS NULL)
          OR (kind='ldap' AND role_ref<>(SELECT directory_role FROM public.users WHERE id=target_id))
          OR EXISTS(SELECT FROM public.role_permissions WHERE role_id=role_ref AND permission='access.manage')
          THEN RAISE insufficient_privilege; END IF;
        INSERT INTO public.role_grants VALUES(org,target_id,role_ref,asset_ref);
      END LOOP;
    END IF;
  END IF;
  INSERT INTO public.access_changes(organization_id,actor,request_key,correlation_id,action,target,details,result_version)
    VALUES(org,operator_id,request_id,correlation,op,target_id,data,current_version);
  RETURN jsonb_strip_nulls(jsonb_build_object('id',target_id,'version',current_version,'replayed',false,'expiresAt',expiry));
END;
$$;

CREATE OR REPLACE FUNCTION apply_team_change(sid uuid, request_id uuid, correlation uuid,
  op text, requested uuid, data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  operator_id uuid;
  org uuid;
  target_id uuid := coalesce(requested,gen_random_uuid());
  previous public.access_changes%ROWTYPE;
  current_version integer;
  member_id uuid;
  item jsonb;
  role_ref uuid;
  asset_ref uuid;
BEGIN
  SELECT organization_id INTO org FROM public.users WHERE id=public.access_operator(sid);
  IF org IS NULL THEN RAISE insufficient_privilege; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(org::text,812));
  operator_id := public.access_operator(sid);
  IF operator_id IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO previous FROM public.access_changes WHERE actor=operator_id AND request_key=request_id;
  IF FOUND THEN
    IF previous.action<>op OR public.normalize_legacy_version_record(previous.details) IS DISTINCT FROM data OR (requested IS NOT NULL AND previous.target<>requested)
      THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',previous.target,'version',previous.result_version,'replayed',true);
  END IF;

  IF op='adminCreateTeam' AND requested IS NULL THEN
    IF (SELECT count(*) FROM public.teams WHERE organization_id=org)>=500
      THEN RAISE EXCEPTION 'CONSOLE_LIMIT'; END IF;
    INSERT INTO public.teams(id,organization_id,name) VALUES(target_id,org,data->>'name');
    current_version := 1;
  ELSIF op='adminSetTeam' AND requested IS NOT NULL THEN
    SELECT access_version INTO current_version FROM public.teams
      WHERE organization_id=org AND id=target_id FOR UPDATE;
    IF NOT FOUND THEN RAISE no_data_found; END IF;
    IF current_version IS DISTINCT FROM (data->>'version')::integer
      THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
    UPDATE public.teams SET name=data->>'name',access_version=access_version+1
      WHERE id=target_id RETURNING access_version INTO current_version;
    DELETE FROM public.team_members WHERE team_id=target_id AND organization_id=org;
    DELETE FROM public.team_grants WHERE team_id=target_id AND organization_id=org;
  ELSE
    RAISE insufficient_privilege;
  END IF;

  FOR member_id IN SELECT jsonb_array_elements_text(data->'memberIds')::uuid LOOP
    IF NOT EXISTS(SELECT FROM public.users WHERE organization_id=org AND id=member_id)
      THEN RAISE no_data_found; END IF;
    IF member_id=operator_id OR NOT EXISTS(SELECT FROM public.users WHERE id=member_id AND provider='local')
      OR EXISTS(SELECT FROM public.role_grants g JOIN public.role_permissions p ON p.role_id=g.role_id
        WHERE g.user_id=member_id AND p.permission='access.manage')
      THEN RAISE insufficient_privilege; END IF;
    INSERT INTO public.team_members VALUES(org,target_id,member_id);
  END LOOP;
  FOR item IN SELECT jsonb_array_elements(data->'grants') LOOP
    role_ref := (item->>'roleId')::uuid;
    asset_ref := (item->>'assetId')::uuid;
    IF NOT EXISTS(SELECT FROM public.roles WHERE organization_id=org AND id=role_ref)
      OR NOT EXISTS(SELECT FROM public.assets WHERE organization_id=org AND id=asset_ref)
      THEN RAISE no_data_found; END IF;
    IF EXISTS(SELECT FROM public.role_permissions WHERE role_id=role_ref AND permission='access.manage')
      THEN RAISE insufficient_privilege; END IF;
    INSERT INTO public.team_grants VALUES(org,target_id,role_ref,asset_ref);
  END LOOP;

  INSERT INTO public.access_changes(organization_id,actor,request_key,correlation_id,action,target,details,result_version)
    VALUES(org,operator_id,request_id,correlation,op,target_id,data,current_version);
  RETURN jsonb_build_object('id',target_id,'version',current_version,'replayed',false);
END;
$$;

CREATE OR REPLACE FUNCTION govern_finding(sid uuid, target uuid, control text, request_id uuid, correlation uuid, data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  org uuid;
  actor uuid;
  context jsonb;
  prior public.finding_events%ROWTYPE;
  event_id uuid;
  supplied_version integer := (data->>'version')::integer;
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
      IS DISTINCT FROM (target,control,supplied_version+1,operation,data->>'ticket',data->>'justification',duration)
      THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',prior.id,'version',prior.version,'replayed',true);
  END IF;
  IF supplied_version IS DISTINCT FROM (context->>'version')::integer THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;
  IF NOT ((context->'actions') ? operation) THEN RAISE insufficient_privilege; END IF;
  recorded := clock_timestamp();
  INSERT INTO public.finding_events(organization_id,assessment_id,evidence_id,control_id,version,
    actor_id,request_key,correlation_id,action,ticket,justification,occurred_at,days,deadline)
    VALUES(org,target,(context->>'evidenceId')::uuid,control,supplied_version+1,actor,request_id,correlation,
      operation,data->>'ticket',data->>'justification',recorded,duration,recorded+duration*interval '24 hours')
    RETURNING id INTO event_id;
  RETURN jsonb_build_object('id',event_id,'version',supplied_version+1,'replayed',false);
END;
$$;

CREATE OR REPLACE FUNCTION request_rotation(sid uuid, request_id uuid, correlation uuid, data jsonb, key_print text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  operator_id uuid;
  operation text := data->>'action';
  desired integer := (data->>'target')::integer;
  supplied_version integer := (data->>'version')::integer;
  job public.rotations%ROWTYPE;
  prior public.rotation_events%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(812,12);
  operator_id := public.rotation_operator(sid);
  IF operator_id IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO prior FROM public.rotation_events WHERE actor=operator_id AND request_key=request_id;
  IF FOUND THEN
    IF public.normalize_legacy_version_record(prior.command) IS DISTINCT FROM data THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',prior.rotation_id,'version',prior.version,'replayed',true);
  END IF;
  IF operation='start' THEN
    IF supplied_version IS DISTINCT FROM 0 OR desired IS DISTINCT FROM
      (SELECT version+1 FROM public.evidence_key_versions WHERE active)
      OR EXISTS(SELECT FROM public.rotations WHERE state<>'completed')
      THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;
    INSERT INTO public.rotations(target,fingerprint,actor,correlation_id,state)
      VALUES(desired,key_print,operator_id,correlation,'queued') RETURNING * INTO job;
  ELSE
    SELECT * INTO job FROM public.rotations WHERE target=desired FOR UPDATE;
    IF NOT FOUND OR supplied_version IS DISTINCT FROM job.version OR NOT (
      (operation='cancel' AND job.state IN ('queued','running')) OR
      (operation='resume' AND job.state IN ('failed','canceled')))
      THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;
    IF operation='resume' AND key_print IS DISTINCT FROM job.fingerprint
      THEN RAISE EXCEPTION 'KEY_UNAVAILABLE'; END IF;
    UPDATE public.rotations SET version=version+1,updated_at=clock_timestamp(),
      actor=operator_id,correlation_id=correlation,
      state=CASE WHEN operation='cancel' THEN 'canceled' WHEN activated THEN 'running' ELSE 'queued' END
      WHERE target=desired RETURNING * INTO job;
  END IF;
  INSERT INTO public.rotation_events(rotation_id,version,actor,correlation_id,state,request_key,command)
    VALUES(job.id,job.version,operator_id,correlation,job.state,request_id,data);
  RETURN jsonb_build_object('id',job.id,'version',job.version,'replayed',false);
END;
$$;

