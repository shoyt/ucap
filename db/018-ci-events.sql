-- A separate public signing-key binding for one explicitly registered source
-- and one scoped service actor. No CI private key is stored by UCAP.
CREATE TABLE ci_bindings (
 organization_id uuid NOT NULL, asset_id uuid NOT NULL, actor_id uuid NOT NULL,
 public_key text NOT NULL CHECK(public_key ~ '^[a-f0-9]{64}$'),
 enabled boolean NOT NULL, version integer NOT NULL CHECK(version>0),
 PRIMARY KEY(organization_id,asset_id),
 FOREIGN KEY(organization_id,asset_id) REFERENCES assets(organization_id,id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES users(organization_id,id)
);
CREATE TABLE ci_events (
 organization_id uuid NOT NULL, asset_id uuid NOT NULL, event_id uuid NOT NULL,
 actor_id uuid NOT NULL, assessment_id uuid NOT NULL UNIQUE, binding_version integer NOT NULL CHECK(binding_version>0),
 repository_id text NOT NULL CHECK(repository_id='ucap.synthetic.git.good.v1'),
 commit_id text NOT NULL CHECK(commit_id ~ '^[a-f0-9]{40}$'),
 snapshot_digest text NOT NULL CHECK(snapshot_digest ~ '^[a-f0-9]{64}$'),
 issued_at bigint NOT NULL CHECK(issued_at>=0), fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
 public_key text NOT NULL CHECK(public_key ~ '^[a-f0-9]{64}$'),
 signature text NOT NULL CHECK(signature ~ '^[a-f0-9]{128}$'),
 correlation_id uuid NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organization_id,asset_id,event_id),
 FOREIGN KEY(organization_id,actor_id) REFERENCES users(organization_id,id),
 FOREIGN KEY(organization_id,asset_id,assessment_id,snapshot_digest)
   REFERENCES assessments(organization_id,asset_id,id,snapshot_digest)
);
GRANT SELECT ON ci_bindings,ci_events TO ucap_api;
-- No direct inserts/updates/deletes granted on either table.

CREATE FUNCTION ci_scope(org uuid, actor uuid, asset uuid) RETURNS boolean
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT EXISTS (SELECT FROM public.users u WHERE u.organization_id=org AND u.id=actor
   AND u.provider='service' AND NOT u.disabled)
 AND (SELECT count(DISTINCT p.permission)=2
   FROM public.effective_grants g JOIN public.role_permissions p ON p.role_id=g.role_id
   WHERE g.organization_id=org AND g.user_id=actor AND g.asset_id=asset
   AND p.permission IN ('asset.read','assessment.start'))
$$;
REVOKE ALL ON FUNCTION ci_scope(uuid,uuid,uuid) FROM PUBLIC;

CREATE FUNCTION apply_ci_binding(sid uuid, request_id uuid, correlation uuid, asset uuid, data jsonb)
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
 IF NOT EXISTS(SELECT FROM public.assets a WHERE a.organization_id=org AND a.id=asset AND a.fixture='git-good')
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
CREATE FUNCTION accept_ci_event(sid uuid, asset uuid, event uuid, binding_version integer,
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
   WHERE b.organization_id=org AND b.asset_id=asset AND b.actor_id=service_actor AND b.enabled
   AND b.version=binding_version AND b.public_key=key_value AND a.fixture='git-good' AND a.snapshot_digest=pin)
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
