CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations,
    username text NOT NULL UNIQUE CHECK (username COLLATE "C" ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
    disabled boolean NOT NULL DEFAULT false,
    password_profile text NOT NULL DEFAULT 'argon2id-v1' CHECK (password_profile = 'argon2id-v1'),
    password_salt bytea NOT NULL CHECK (octet_length(password_salt) = 16),
    password_hash bytea NOT NULL CHECK (octet_length(password_hash) = 32),
    UNIQUE (organization_id, id)
);

CREATE TABLE roles (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL REFERENCES organizations,
    name text NOT NULL,
    UNIQUE (organization_id, name),
    UNIQUE (organization_id, id)
);

CREATE TABLE role_permissions (
    role_id uuid NOT NULL REFERENCES roles,
    permission text NOT NULL CHECK (permission IN (
        'asset.register', 'asset.read', 'assessment.start',
        'assessment.read', 'assessment.cancel', 'evidence.read'
    )),
    PRIMARY KEY (role_id, permission)
);

CREATE TABLE role_grants (
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role_id uuid NOT NULL,
    asset_id uuid,
    FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
    FOREIGN KEY (organization_id, role_id) REFERENCES roles(organization_id, id),
    UNIQUE NULLS NOT DISTINCT (organization_id, user_id, role_id, asset_id)
);

CREATE TABLE sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    user_id uuid NOT NULL,
    token_digest bytea NOT NULL UNIQUE CHECK (octet_length(token_digest) = 32),
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
    revoked_at timestamptz,
    FOREIGN KEY (organization_id, user_id) REFERENCES users(organization_id, id),
    CHECK (expires_at > created_at AND expires_at <= created_at + interval '15 minutes')
);
CREATE INDEX sessions_expiry ON sessions(expires_at);

CREATE TABLE login_windows (
    account_key bytea PRIMARY KEY CHECK (octet_length(account_key) = 32),
    starts_at timestamptz NOT NULL DEFAULT now(),
    attempts smallint NOT NULL DEFAULT 1 CHECK (attempts BETWEEN 1 AND 5)
);
CREATE INDEX login_windows_expiry ON login_windows(starts_at);

CREATE TABLE identity_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    occurred_at timestamptz NOT NULL DEFAULT now(),
    organization_id uuid,
    user_id uuid,
    event text NOT NULL CHECK (event IN ('bootstrap', 'login.denied', 'login.success', 'logout'))
);

-- The marker survives account deletion. Its unique key serializes first-use races.
CREATE TABLE identity_bootstrap (
    singleton boolean PRIMARY KEY CHECK (singleton),
    completed_at timestamptz NOT NULL DEFAULT now()
);

-- No reusable database grants to create administrators or to reset bootstrap.
REVOKE INSERT, SELECT ON organizations FROM ucap_bootstrap;
CREATE FUNCTION bootstrap_local(login_name text, salt bytea, verifier bytea)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
    org uuid;
    actor uuid;
    admin_role uuid;
BEGIN
    INSERT INTO public.identity_bootstrap(singleton) VALUES (true) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO public.organizations(name) VALUES ('Local') RETURNING id INTO org;
    INSERT INTO public.users(organization_id, username, password_salt, password_hash)
        VALUES (org, login_name, salt, verifier) RETURNING id INTO actor;
    INSERT INTO public.roles(organization_id, name) VALUES (org, 'Administrator') RETURNING id INTO admin_role;
    INSERT INTO public.role_permissions(role_id, permission) VALUES
        (admin_role, 'asset.register'), (admin_role, 'asset.read'),
        (admin_role, 'assessment.start'), (admin_role, 'assessment.read'),
        (admin_role, 'assessment.cancel'), (admin_role, 'evidence.read');
    INSERT INTO public.role_grants(organization_id, user_id, role_id) VALUES (org, actor, admin_role);
    INSERT INTO public.identity_events(organization_id, user_id, event) VALUES (org, actor, 'bootstrap');
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION bootstrap_local(text, bytea, bytea) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION bootstrap_local(text, bytea, bytea) TO ucap_bootstrap;

GRANT SELECT ON users, role_grants, role_permissions TO ucap_api;
GRANT SELECT, INSERT (user_id, organization_id, token_digest), UPDATE (revoked_at)
    ON sessions TO ucap_api;
GRANT SELECT, INSERT, DELETE, UPDATE ON login_windows TO ucap_api;
GRANT INSERT (organization_id, user_id, event) ON identity_events TO ucap_api;
GRANT SELECT ON role_permissions, role_grants TO ucap_worker;
GRANT SELECT (id, organization_id, disabled) ON users TO ucap_worker;
