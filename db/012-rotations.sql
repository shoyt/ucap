-- The mounted KEK namespace belongs to the installation, not an individual tenant.
CREATE TABLE rotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target integer NOT NULL UNIQUE CHECK(target>1),
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[0-9a-f]{64}$'),
  actor uuid NOT NULL REFERENCES users,
  correlation_id uuid NOT NULL,
  state text NOT NULL CHECK(state IN ('queued','running','canceled','failed','completed')),
  version integer NOT NULL DEFAULT 1,
  activated boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX one_rotation ON rotations((true)) WHERE state<>'completed';
CREATE TABLE rotation_events (
  rotation_id uuid NOT NULL REFERENCES rotations,
  version integer NOT NULL,
  actor uuid NOT NULL REFERENCES users,
  correlation_id uuid NOT NULL,
  state text NOT NULL,
  request_key uuid,
  command jsonb,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(rotation_id,version),
  UNIQUE(actor,request_key)
);

CREATE FUNCTION rotation_operator(sid uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT user_id FROM public.identity_events
  WHERE event='bootstrap' AND provider='local' AND user_id=public.access_operator(sid) LIMIT 1
$$;
CREATE FUNCTION rotation_status(sid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  active_version integer;
BEGIN
  IF public.rotation_operator(sid) IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT version INTO STRICT active_version FROM public.evidence_key_versions WHERE active;
  RETURN jsonb_build_object(
    'activeVersion',active_version,
    'remaining',(SELECT count(*) FROM public.evidence_objects WHERE state='verified' AND key_version<>active_version),
    'retained',(SELECT count(*) FROM public.evidence_objects WHERE state NOT IN ('verified','deleted') AND key_version<>active_version),
    'latest',(SELECT jsonb_build_object('id',id,'target',target,'state',state,'version',version,
      'activated',activated,'updatedAt',updated_at) FROM public.rotations ORDER BY target DESC LIMIT 1),
    'events',ARRAY(SELECT jsonb_build_object('actorId',actor,'state',state,'version',version,
      'rotationId',rotation_id,'occurredAt',occurred_at,'correlationId',correlation_id,'ticket',command->>'ticket')
      FROM public.rotation_events ORDER BY occurred_at DESC LIMIT 25));
END;
$$;

CREATE FUNCTION request_rotation(sid uuid, request_id uuid, correlation uuid, data jsonb, key_print text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  operator_id uuid;
  operation text := data->>'action';
  desired integer := (data->>'target')::integer;
  expected integer := (data->>'expectedVersion')::integer;
  job public.rotations%ROWTYPE;
  prior public.rotation_events%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(812,12);
  operator_id := public.rotation_operator(sid);
  IF operator_id IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT * INTO prior FROM public.rotation_events WHERE actor=operator_id AND request_key=request_id;
  IF FOUND THEN
    IF prior.command IS DISTINCT FROM data THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
    RETURN jsonb_build_object('id',prior.rotation_id,'version',prior.version,'replayed',true);
  END IF;
  IF operation='start' THEN
    IF expected IS DISTINCT FROM 0 OR desired IS DISTINCT FROM
      (SELECT version+1 FROM public.evidence_key_versions WHERE active)
      OR EXISTS(SELECT FROM public.rotations WHERE state<>'completed')
      THEN RAISE EXCEPTION 'VERSION_OR_STATE_CONFLICT'; END IF;
    INSERT INTO public.rotations(target,fingerprint,actor,correlation_id,state)
      VALUES(desired,key_print,operator_id,correlation,'queued') RETURNING * INTO job;
  ELSE
    SELECT * INTO job FROM public.rotations WHERE target=desired FOR UPDATE;
    IF NOT FOUND OR expected IS DISTINCT FROM job.version OR NOT (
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
REVOKE ALL ON FUNCTION rotation_operator(uuid),rotation_status(uuid),request_rotation(uuid,uuid,uuid,jsonb,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rotation_status(uuid),request_rotation(uuid,uuid,uuid,jsonb,text) TO ucap_api;
GRANT SELECT, UPDATE(state,version,activated,updated_at) ON rotations TO ucap_worker;
GRANT INSERT(rotation_id,version,actor,correlation_id,state) ON rotation_events TO ucap_worker;
