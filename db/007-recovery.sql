-- Only the trusted database operator can invoke recovery. No runtime grant.
ALTER TABLE users ADD COLUMN credential_generation bigint NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN credential_generation bigint NOT NULL DEFAULT 0;
GRANT INSERT (credential_generation) ON sessions TO ucap_api;

CREATE TABLE administrator_recoveries (
    ticket text PRIMARY KEY CHECK (ticket COLLATE "C" ~ '^[A-Z0-9][A-Z0-9_-]{2,63}$'),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    operator_role name NOT NULL DEFAULT session_user,
    requested_id uuid NOT NULL,
    organization_id uuid,
    succeeded boolean NOT NULL,
    revoked_sessions integer NOT NULL CHECK (revoked_sessions >= 0)
);

CREATE FUNCTION recover_local_admin(target uuid, login_name text, request_ticket text,
                                    salt bytea, verifier bytea)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    org uuid;
    revoked integer := 0;
BEGIN
    -- Require the original enabled bootstrap account AND a current, unscoped
    -- administrator grant. Never restore a removed grant or enable an account.
    SELECT u.organization_id INTO org
      FROM public.users u
      JOIN public.role_grants g ON (g.organization_id,g.user_id)=(u.organization_id,u.id)
      JOIN public.roles r ON r.id=g.role_id
      WHERE u.id=target AND u.username=login_name AND u.provider='local' AND NOT u.disabled
        AND g.asset_id IS NULL AND r.name='Administrator'
        AND EXISTS (SELECT FROM public.identity_events e WHERE e.user_id=u.id
                    AND e.organization_id=u.organization_id AND e.event='bootstrap' AND e.provider='local')
      FOR UPDATE OF u,g,r;
    IF FOUND THEN
        UPDATE public.users SET password_salt=salt, password_hash=verifier,
          credential_generation=credential_generation+1 WHERE id=target;
        UPDATE public.sessions SET revoked_at=clock_timestamp()
          WHERE user_id=target AND revoked_at IS NULL AND expires_at>clock_timestamp();
        GET DIAGNOSTICS revoked = ROW_COUNT;
        DELETE FROM public.login_windows WHERE account_key=sha256(convert_to(login_name,'UTF8'));
    END IF;
    -- Duplicate tickets abort the transaction, including any password change.
    INSERT INTO public.administrator_recoveries
      (ticket,requested_id,organization_id,succeeded,revoked_sessions)
      VALUES (request_ticket,target,org,org IS NOT NULL,revoked);
    RETURN org IS NOT NULL;
END;
$$;
REVOKE ALL ON FUNCTION recover_local_admin(uuid,text,text,bytea,bytea) FROM PUBLIC;
