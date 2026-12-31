-- Existing accounts stay local. Only an operator can provision a directory mapping.
ALTER TABLE users
  DROP CONSTRAINT users_username_key,
  ADD COLUMN provider text NOT NULL DEFAULT 'local',
  ADD UNIQUE (provider, username),
  ALTER COLUMN password_hash DROP NOT NULL,
  ALTER COLUMN password_salt DROP NOT NULL,
  ALTER COLUMN password_profile DROP NOT NULL,
  ADD COLUMN directory_dn text,
  ADD COLUMN directory_subject uuid UNIQUE,
  ADD COLUMN directory_group text,
  ADD COLUMN directory_role uuid,
  ADD COLUMN directory_version uuid,
  ADD FOREIGN KEY (organization_id, directory_role) REFERENCES roles(organization_id, id),
  ADD CONSTRAINT identity_shape CHECK (
    (provider='local' AND password_profile IS NOT NULL AND password_hash IS NOT NULL
     AND password_salt IS NOT NULL AND directory_dn IS NULL AND directory_subject IS NULL
     AND directory_group IS NULL AND directory_role IS NULL AND directory_version IS NULL)
    OR
    (provider='ldap' AND password_profile IS NULL AND password_hash IS NULL AND password_salt IS NULL
     AND directory_subject IS NOT NULL AND directory_role IS NOT NULL AND directory_version IS NOT NULL
     AND directory_dn IS NOT NULL AND length(btrim(directory_dn)) BETWEEN 1 AND 512
     AND directory_group IS NOT NULL AND length(btrim(directory_group)) BETWEEN 1 AND 512)
  );

CREATE FUNCTION stamp_directory_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.provider<>OLD.provider THEN
    RAISE EXCEPTION 'An identity cannot change providers';
  END IF;
  IF NEW.provider='ldap' THEN NEW.directory_version := gen_random_uuid(); END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER stamp_mapping BEFORE INSERT OR UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION stamp_directory_mapping();

ALTER TABLE sessions ADD COLUMN directory_version uuid;
GRANT INSERT (directory_version) ON sessions TO ucap_api;
GRANT SELECT (directory_role) ON users TO ucap_worker;

ALTER TABLE identity_events ADD COLUMN provider text NOT NULL DEFAULT 'local'
  CHECK (provider IN ('local','ldap'));
GRANT INSERT (provider) ON identity_events TO ucap_api;
