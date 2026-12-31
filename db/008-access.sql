-- Bound administrator changes to one organization and one unscoped local operator.
ALTER TABLE users ADD COLUMN access_version integer NOT NULL DEFAULT 1;
ALTER TABLE roles ADD COLUMN access_version integer NOT NULL DEFAULT 1;
CREATE TABLE permissions (code text PRIMARY KEY, delegable boolean NOT NULL);
INSERT INTO permissions VALUES
  ('asset.read',true),('asset.register',true),('assessment.read',true),
  ('assessment.start',true),('assessment.cancel',true),('evidence.read',true),
  ('access.manage',false);
ALTER TABLE role_permissions DROP CONSTRAINT role_permissions_permission_check,
  ADD FOREIGN KEY (permission) REFERENCES permissions(code);
INSERT INTO role_permissions
  SELECT DISTINCT r.id,'access.manage' FROM roles r
    JOIN role_grants g ON g.role_id=r.id
    JOIN identity_events e ON e.user_id=g.user_id AND e.organization_id=r.organization_id
    WHERE r.name='Administrator' AND e.event='bootstrap' AND e.provider='local';
CREATE FUNCTION seed_admin_permission() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.role_permissions VALUES (NEW.id,'access.manage');
  RETURN NEW;
END;
$$;
CREATE TRIGGER seed_admin AFTER INSERT ON roles FOR EACH ROW
  WHEN (NEW.name='Administrator') EXECUTE FUNCTION seed_admin_permission();

-- Service identities never have a password or a directory mapping.
ALTER TABLE users DROP CONSTRAINT identity_shape;
ALTER TABLE users ADD CONSTRAINT identity_shape CHECK (
  (provider IN ('local','service') AND directory_dn IS NULL AND directory_subject IS NULL
   AND directory_group IS NULL AND directory_role IS NULL AND directory_version IS NULL
   AND ((provider='local' AND password_profile IS NOT NULL AND password_hash IS NOT NULL AND password_salt IS NOT NULL)
     OR (provider='service' AND password_profile IS NULL AND password_hash IS NULL AND password_salt IS NULL)))
  OR (provider='ldap' AND password_profile IS NULL AND password_hash IS NULL AND password_salt IS NULL
   AND directory_subject IS NOT NULL AND directory_role IS NOT NULL AND directory_version IS NOT NULL
   AND directory_dn IS NOT NULL AND length(btrim(directory_dn)) BETWEEN 1 AND 512
   AND directory_group IS NOT NULL AND length(btrim(directory_group)) BETWEEN 1 AND 512)
);
ALTER TABLE identity_events DROP CONSTRAINT identity_events_provider_check,
  ADD CHECK(provider IN ('local','ldap','service'));
ALTER TABLE sessions ADD COLUMN service boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT sessions_check,
  ADD CHECK(expires_at>created_at AND expires_at<=created_at+
    CASE WHEN service THEN interval '30 days' ELSE interval '15 minutes' END);
CREATE UNIQUE INDEX one_service_credential ON sessions(user_id) WHERE service AND revoked_at IS NULL;

CREATE TABLE access_changes (
  organization_id uuid NOT NULL, actor uuid NOT NULL, request_key uuid NOT NULL,
  correlation_id uuid NOT NULL, occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  action text NOT NULL, target uuid NOT NULL, details jsonb NOT NULL, result_version integer NOT NULL,
  PRIMARY KEY(actor,request_key),
  FOREIGN KEY(organization_id,actor) REFERENCES users(organization_id,id)
);
GRANT SELECT ON roles,permissions,access_changes TO ucap_api;

CREATE FUNCTION access_operator(sid uuid) RETURNS uuid
LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
  SELECT u.id FROM public.sessions s
  JOIN public.users u ON u.id=s.user_id
  JOIN public.role_grants g ON g.user_id=u.id
  JOIN public.role_permissions p ON p.role_id=g.role_id
  WHERE s.id=sid AND s.expires_at>clock_timestamp() AND s.revoked_at IS NULL
    AND s.credential_generation=u.credential_generation AND NOT u.disabled
    AND u.provider='local' AND g.asset_id IS NULL AND p.permission='access.manage'
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION access_operator(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION access_operator(uuid) TO ucap_api;

-- No direct write grants on role, account, permission or audit tables.
CREATE FUNCTION apply_access_change(sid uuid, request_id uuid, correlation uuid,
  op text, requested uuid, data jsonb, salt bytea, verifier bytea, credential bytea)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  operator_id uuid;
  org uuid;
  target_id uuid := coalesce(requested,gen_random_uuid());
  previous public.access_changes%ROWTYPE;
  current_version integer;
  expected integer := (data->>'expectedVersion')::integer;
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
    IF previous.action<>op OR previous.details<>data OR (requested IS NOT NULL AND previous.target<>requested)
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
      IF current_version IS DISTINCT FROM expected THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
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
      IF current_version IS DISTINCT FROM expected THEN RAISE EXCEPTION 'VERSION_CONFLICT'; END IF;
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
REVOKE ALL ON FUNCTION apply_access_change(uuid,uuid,uuid,text,uuid,jsonb,bytea,bytea,bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_access_change(uuid,uuid,uuid,text,uuid,jsonb,bytea,bytea,bytea) TO ucap_api;
