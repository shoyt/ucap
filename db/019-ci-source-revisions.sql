-- Preserve the original migration and immutable receipts. Add the approved
-- synthetic successor and an independent database source/commit/pin boundary.
CREATE TABLE ci_sources (
 fixture text PRIMARY KEY, repository_id text NOT NULL,
 commit_id text NOT NULL CHECK(commit_id ~ '^[a-f0-9]{40}$'),
 snapshot_digest text NOT NULL UNIQUE CHECK(snapshot_digest ~ '^[a-f0-9]{64}$'),
 UNIQUE(repository_id,commit_id,snapshot_digest)
);
INSERT INTO ci_sources VALUES
 ('git-good','ucap.synthetic.git.good.v1','d8a2aada4a789420c7ccf60fe811274352e7923d','98ceba8df0e8f6cbd63967b3ea48b3e675503e41ef604398d6d1e679c393fc21'),
 ('git-bad','ucap.synthetic.git.good.v1','df0d152f5174098fdc8c2e61433fe8aabc347fd1','77a8b0792f2b2013d4e4d84b6339fe381a0ba9460ca18d6c293db421c69e2990');
GRANT SELECT ON ci_sources TO ucap_api;
ALTER TABLE ci_events ADD FOREIGN KEY(repository_id,commit_id,snapshot_digest)
 REFERENCES ci_sources(repository_id,commit_id,snapshot_digest);

CREATE OR REPLACE FUNCTION apply_ci_binding(sid uuid, request_id uuid, correlation uuid, asset uuid, data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 operator_id uuid := public.access_operator(sid);
 org uuid;
 previous public.access_changes%ROWTYPE;
 prior integer;
 next_version integer;
 service_actor uuid := (data->>'serviceId')::uuid;
 supplied integer := (data->>'version')::integer;
 active boolean := (data->>'enabled')::boolean;
 key_value text := data->>'publicKey';
BEGIN
 SELECT organization_id INTO org FROM public.users WHERE id=operator_id;
 IF org IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(org::text,812));
 IF public.access_operator(sid) IS DISTINCT FROM operator_id THEN RAISE insufficient_privilege; END IF;
 SELECT * INTO previous FROM public.access_changes WHERE access_changes.actor=operator_id AND request_key=request_id;
 IF FOUND THEN
   IF previous.action<>'adminSetCiBinding' OR previous.target<>asset OR previous.details<>data
   THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   RETURN jsonb_build_object('id',asset,'version',previous.result_version,'replayed',true);
 END IF;
 IF NOT EXISTS(SELECT FROM public.assets a JOIN public.ci_sources src ON (src.fixture,src.snapshot_digest)=(a.fixture,a.snapshot_digest) WHERE a.organization_id=org AND a.id=asset)
 THEN RAISE no_data_found; END IF;
 IF NOT EXISTS(SELECT FROM public.users u WHERE u.organization_id=org AND u.id=service_actor AND u.provider='service')
 THEN RAISE insufficient_privilege; END IF;
 IF active AND NOT public.ci_scope(org,service_actor,asset) THEN RAISE insufficient_privilege; END IF;
 SELECT version INTO prior FROM public.ci_bindings WHERE organization_id=org AND asset_id=asset;
 IF coalesce(prior,0) IS DISTINCT FROM supplied THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
 next_version := supplied + 1;
 INSERT INTO public.ci_bindings VALUES(org,asset,service_actor,key_value,active,next_version)
 ON CONFLICT(organization_id,asset_id) DO UPDATE SET actor_id=excluded.actor_id,
   public_key=excluded.public_key,enabled=excluded.enabled,version=excluded.version;
 INSERT INTO public.access_changes(organization_id,actor,request_key,correlation_id,action,target,details,result_version)
 VALUES(org,operator_id,request_id,correlation,'adminSetCiBinding',asset,data,next_version);
 RETURN jsonb_build_object('id',asset,'version',next_version,'replayed',false);
END;
$$;
REVOKE ALL ON FUNCTION apply_ci_binding(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_ci_binding(uuid,uuid,uuid,uuid,jsonb) TO ucap_api;

-- The trusted API checks the Ed25519 signature before this function. Recheck
-- current session, scope, key version and freshness under the same org lock
-- as grant/key changes; commit receipt, request key and queue job together.
CREATE OR REPLACE FUNCTION accept_ci_event(sid uuid, asset uuid, event uuid, binding_version integer,
 repository text, commit_sha text, pin text, event_time bigint, fingerprint text,
 key_value text, signature text, correlation uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
 org uuid;
 service_actor uuid;
 id_value uuid := gen_random_uuid();
 prior public.request_keys%ROWTYPE;
 clock_seconds bigint;
BEGIN
 SELECT s.organization_id,s.user_id INTO org,service_actor FROM public.sessions s WHERE s.id=sid;
 IF org IS NULL THEN RAISE insufficient_privilege; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(org::text,812));
 PERFORM 1 FROM public.sessions s JOIN public.users u
   ON (s.organization_id,s.user_id)=(u.organization_id,u.id)
   WHERE s.id=sid AND s.organization_id=org AND s.user_id=service_actor AND s.service
   AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
   AND s.credential_generation=u.credential_generation AND u.provider='service' AND NOT u.disabled FOR SHARE OF s,u;
 IF NOT FOUND OR NOT public.ci_scope(org,service_actor,asset)
 OR NOT EXISTS(SELECT FROM public.ci_bindings b JOIN public.assets a
   ON (b.organization_id,b.asset_id)=(a.organization_id,a.id)
   JOIN public.ci_sources src ON (src.fixture,src.snapshot_digest)=(a.fixture,a.snapshot_digest)
   WHERE b.organization_id=org AND b.asset_id=asset AND b.actor_id=service_actor AND b.enabled
   AND b.version=binding_version AND b.public_key=key_value AND src.snapshot_digest=pin AND src.repository_id=repository AND src.commit_id=commit_sha)
 THEN RAISE insufficient_privilege; END IF;
 clock_seconds := floor(extract(epoch FROM clock_timestamp()))::bigint;
 IF event_time<clock_seconds-300 OR event_time>clock_seconds+30 THEN RAISE EXCEPTION 'STALE_EVENT'; END IF;
 INSERT INTO public.request_keys VALUES(service_actor,event,fingerprint,id_value) ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN
   SELECT * INTO prior FROM public.request_keys k WHERE k.actor=service_actor AND k.key=event;
   IF prior.digest IS DISTINCT FROM fingerprint OR NOT EXISTS(SELECT FROM public.ci_events e
     WHERE e.organization_id=org AND e.asset_id=asset AND e.event_id=event
       AND e.actor_id=service_actor AND e.assessment_id=prior.resource_id)
   THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
   RETURN prior.resource_id;
 END IF;
 INSERT INTO public.assessments(id,organization_id,asset_id,snapshot_digest,requested_by,profile,correlation_id)
 VALUES(id_value,org,asset,pin,service_actor,'fixture@1.0.0',correlation);
 INSERT INTO public.jobs(id,organization_id) VALUES(id_value,org);
 INSERT INTO public.ci_events(organization_id,asset_id,event_id,actor_id,assessment_id,binding_version,
   repository_id,commit_id,snapshot_digest,issued_at,fingerprint,public_key,signature,correlation_id)
 VALUES(org,asset,event,service_actor,id_value,binding_version,repository,commit_sha,pin,event_time,fingerprint,key_value,signature,correlation);
 RETURN id_value;
END;
$$;
REVOKE ALL ON FUNCTION accept_ci_event(uuid,uuid,uuid,integer,text,text,text,bigint,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accept_ci_event(uuid,uuid,uuid,integer,text,text,text,bigint,text,text,text,uuid) TO ucap_api;
