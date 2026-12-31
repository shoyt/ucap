-- Only the mounted key provider holds KEKs. A version is never recycled.
CREATE TABLE evidence_key_versions (
    version integer PRIMARY KEY CHECK (version > 0),
    active boolean NOT NULL,
    uses integer NOT NULL DEFAULT 0 CHECK (uses BETWEEN 0 AND 1048576)
);
CREATE UNIQUE INDEX one_active_key ON evidence_key_versions(active) WHERE active;
INSERT INTO evidence_key_versions (version, active) VALUES (1, true);
CREATE TABLE evidence_wrap_nonces (
    version integer NOT NULL REFERENCES evidence_key_versions,
    nonce bytea NOT NULL CHECK (octet_length(nonce) = 12),
    PRIMARY KEY (version, nonce)
);

CREATE TABLE evidence_objects (
    id uuid PRIMARY KEY,
    object_id uuid NOT NULL UNIQUE,
    organization_id uuid NOT NULL REFERENCES organizations,
    asset_id uuid NOT NULL,
    assessment_id uuid NOT NULL,
    snapshot_digest text NOT NULL CHECK (snapshot_digest ~ '^[a-f0-9]{64}$'),
    purpose text NOT NULL CHECK (purpose COLLATE "C" ~ '^[A-Za-z0-9._:-]{1,80}$'),
    size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 0 AND 16777216),
    content_digest text NOT NULL CHECK (content_digest ~ '^[a-f0-9]{64}$'),
    ciphertext_digest text NOT NULL CHECK (ciphertext_digest ~ '^[a-f0-9]{64}$'),
    envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope)='object'),
    key_version integer NOT NULL REFERENCES evidence_key_versions,
    revision integer NOT NULL DEFAULT 1,
    state text NOT NULL DEFAULT 'pending'
        CHECK (state IN ('pending','verified','quarantined','deleting','deleted')),
    created_at timestamptz NOT NULL DEFAULT now(),
    verified_at timestamptz,
    retain_until timestamptz,
    held boolean NOT NULL DEFAULT false,
    UNIQUE(organization_id,asset_id,assessment_id,id),
    CHECK (state <> 'verified' OR verified_at IS NOT NULL)
);
CREATE UNIQUE INDEX one_verified_observation ON evidence_objects
    (organization_id, asset_id, assessment_id, purpose) WHERE state='verified';
CREATE INDEX evidence_by_key ON evidence_objects (key_version,id) WHERE state='verified';

CREATE TABLE evidence_audit (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    actor_id uuid NOT NULL,
    correlation_id uuid NOT NULL,
    organization_id uuid,
    asset_id uuid,
    evidence_id uuid,
    event text NOT NULL,
    key_version integer
);

-- API may remove failed objects from consideration but may never re-enable them.
CREATE FUNCTION quarantine_evidence(target uuid, org uuid, asset uuid, expected integer)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog, pg_temp
AS $$
    UPDATE public.evidence_objects SET state='quarantined', revision=revision+1
    WHERE id=target AND organization_id=org AND asset_id=asset
      AND revision=expected AND state='verified'
$$;
REVOKE ALL ON FUNCTION quarantine_evidence(uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION quarantine_evidence(uuid,uuid,uuid,integer) TO ucap_api, ucap_worker;
GRANT SELECT ON evidence_objects TO ucap_api, ucap_worker;
GRANT INSERT, UPDATE (revision, state, envelope, key_version, verified_at)
    ON evidence_objects TO ucap_worker;
GRANT SELECT, INSERT, UPDATE(active, uses) ON evidence_key_versions TO ucap_worker;
GRANT INSERT ON evidence_wrap_nonces TO ucap_worker;
GRANT INSERT ON evidence_audit TO ucap_api, ucap_worker;
