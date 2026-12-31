CREATE TABLE teams (
  id uuid PRIMARY KEY, organization_id uuid NOT NULL REFERENCES organizations,
  name text NOT NULL, access_version integer NOT NULL DEFAULT 1,
  UNIQUE(organization_id,id), UNIQUE(organization_id,name)
);
CREATE TABLE team_members (
  organization_id uuid NOT NULL, team_id uuid NOT NULL, user_id uuid NOT NULL,
  PRIMARY KEY(organization_id,team_id,user_id),
  FOREIGN KEY(organization_id,team_id) REFERENCES teams(organization_id,id),
  FOREIGN KEY(organization_id,user_id) REFERENCES users(organization_id,id)
);
CREATE INDEX member_teams ON team_members(organization_id,user_id);
CREATE TABLE team_grants (
  organization_id uuid NOT NULL, team_id uuid NOT NULL, role_id uuid NOT NULL, asset_id uuid NOT NULL,
  PRIMARY KEY(organization_id,team_id,role_id,asset_id),
  FOREIGN KEY(organization_id,team_id) REFERENCES teams(organization_id,id),
  FOREIGN KEY(organization_id,role_id) REFERENCES roles(organization_id,id),
  FOREIGN KEY(organization_id,asset_id) REFERENCES assets(organization_id,id)
);
GRANT SELECT ON teams,team_members,team_grants TO ucap_api;

-- Only resource checks use inherited grants. Operator and directory checks stay direct.
CREATE VIEW effective_grants AS
  SELECT organization_id,user_id,role_id,asset_id FROM role_grants
  UNION ALL
  SELECT m.organization_id,m.user_id,g.role_id,g.asset_id
  FROM team_members m JOIN team_grants g USING(organization_id,team_id)
  JOIN users u ON u.id=m.user_id AND u.organization_id=m.organization_id
  WHERE u.provider='local';
GRANT SELECT ON effective_grants TO ucap_api,ucap_worker;

CREATE FUNCTION apply_team_change(sid uuid, request_id uuid, correlation uuid,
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
    IF previous.action<>op OR previous.details<>data OR (requested IS NOT NULL AND previous.target<>requested)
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
    IF current_version IS DISTINCT FROM (data->>'expectedVersion')::integer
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
REVOKE ALL ON FUNCTION apply_team_change(uuid,uuid,uuid,text,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION apply_team_change(uuid,uuid,uuid,text,uuid,jsonb) TO ucap_api;
