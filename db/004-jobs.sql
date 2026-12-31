-- Queue rows hold compact scheduling data. Assessment IDs are the job IDs.
CREATE TABLE jobs (
    id uuid PRIMARY KEY,
    organization_id uuid NOT NULL REFERENCES organizations,
    version integer NOT NULL DEFAULT 1 CHECK (version > 0),
    status text NOT NULL DEFAULT 'queued'
        CHECK (status IN ('queued','running','interrupted','completed','failed','canceled')),
    attempt integer NOT NULL DEFAULT 0 CHECK (attempt BETWEEN 0 AND 3),
    fence uuid,
    lease_until timestamptz,
    error_code text CHECK (error_code IN ('SCOPE_REVOKED','SANDBOX_FAILED','INVALID_RESULT','INTERRUPTED','STORAGE_ERROR')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    available_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK ((status='running') = (fence IS NOT NULL)),
    CHECK ((status='running') = (lease_until IS NOT NULL)),
    CHECK ((status IN ('interrupted','failed')) = (error_code IS NOT NULL))
);
CREATE INDEX jobs_ready ON jobs(available_at,id) WHERE status='queued';
CREATE INDEX jobs_retry ON jobs(available_at,id) WHERE status='interrupted';
CREATE INDEX jobs_leases ON jobs(lease_until) WHERE status='running';
CREATE INDEX jobs_active ON jobs(organization_id) WHERE status IN ('queued','running','interrupted');

-- Each committed transition is also an outbox record. Publication can be
-- retried with (job_id,version) as the consumer's idempotency key.
CREATE TABLE job_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id uuid NOT NULL REFERENCES jobs,
    organization_id uuid NOT NULL,
    version integer NOT NULL,
    status text NOT NULL,
    attempt integer NOT NULL,
    error_code text,
    occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    published_at timestamptz,
    UNIQUE (job_id,version)
);
CREATE INDEX job_events_pending ON job_events(occurred_at,id) WHERE published_at IS NULL;

CREATE FUNCTION job_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    IF TG_WHEN='BEFORE' THEN
        -- Exclusive per organization through commit. Replays do not consume capacity.
        PERFORM pg_advisory_xact_lock(1001,hashtext(NEW.organization_id::text));
        IF NOT EXISTS (SELECT FROM public.jobs WHERE id=NEW.id) AND
            (SELECT count(*) FROM public.jobs WHERE organization_id=NEW.organization_id
                AND status IN ('queued','running','interrupted')) >= 32 THEN
            RAISE EXCEPTION USING ERRCODE='UQ001', MESSAGE='QUEUE_FULL';
        END IF;
    ELSE
        INSERT INTO public.job_events(job_id,organization_id,version,status,attempt,error_code)
            VALUES (NEW.id,NEW.organization_id,NEW.version,NEW.status,NEW.attempt,NEW.error_code);
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION job_transition() FROM PUBLIC;
CREATE TRIGGER job_capacity BEFORE INSERT ON jobs FOR EACH ROW EXECUTE FUNCTION job_transition();
CREATE TRIGGER job_history AFTER INSERT OR UPDATE OF status ON jobs FOR EACH ROW EXECUTE FUNCTION job_transition();

-- One short autonomous claim statement at READ COMMITTED. The advisory lock
-- serializes the two-slot allocation only. No locks survive the pool query.
CREATE FUNCTION claim_job() RETURNS TABLE (job_id uuid, token uuid)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(1002,0);
    IF (SELECT count(*) FROM public.jobs WHERE status='running') >= 2 THEN RETURN; END IF;
    RETURN QUERY
    UPDATE public.jobs AS j SET status='running', version=version+1,
        attempt=attempt+1, fence=gen_random_uuid(),
        lease_until=clock_timestamp()+interval '45 seconds', updated_at=clock_timestamp()
    WHERE j.id=(
        SELECT q.id FROM public.jobs q WHERE q.status='queued' AND q.available_at<=statement_timestamp()
        ORDER BY q.available_at,q.id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING j.id,j.fence;
END;
$$;

CREATE FUNCTION cancel_job(target uuid, expected integer) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    WITH changed AS (
        UPDATE public.jobs SET status='canceled',version=version+1,updated_at=clock_timestamp(),
            fence=NULL,lease_until=NULL,error_code=NULL
        WHERE id=target AND version=expected AND status IN ('queued','running','interrupted')
        RETURNING 1
    ) SELECT EXISTS (SELECT FROM changed)
$$;

-- Heartbeats never change the public version or allow expired ownership to revive.
CREATE FUNCTION renew_job(target uuid, token uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    WITH changed AS (
        UPDATE public.jobs SET lease_until=clock_timestamp()+interval '45 seconds'
        WHERE id=target AND status='running' AND fence=token AND lease_until>clock_timestamp()
        RETURNING 1
    ) SELECT EXISTS (SELECT FROM changed)
$$;

-- A null failure code denotes success. Stale attempts cannot publish any result.
CREATE FUNCTION finish_job(target uuid, token uuid, failure text) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
    WITH changed AS (
        UPDATE public.jobs SET
            status=CASE WHEN failure IS NULL THEN 'completed'
                        WHEN failure IN ('INTERRUPTED','STORAGE_ERROR') AND attempt<3 THEN 'interrupted'
                        ELSE 'failed' END,
            updated_at=clock_timestamp(), version=version+1, error_code=failure,
            available_at=clock_timestamp()+interval '1 second'*(1 << (attempt-1)),
            fence=NULL, lease_until=NULL
        WHERE id=target AND status='running' AND fence=token AND lease_until>clock_timestamp()
        RETURNING 1
    ) SELECT EXISTS (SELECT FROM changed)
$$;

CREATE FUNCTION recover_jobs() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
    UPDATE public.jobs SET
        status=CASE WHEN attempt<3 THEN 'interrupted' ELSE 'failed' END,
        updated_at=clock_timestamp(), version=version+1, error_code='INTERRUPTED',
        available_at=clock_timestamp()+interval '1 second'*(1 << (attempt-1)),
        fence=NULL, lease_until=NULL
    WHERE id IN (SELECT id FROM public.jobs WHERE status='running' AND lease_until<=statement_timestamp()
        ORDER BY lease_until LIMIT 2 FOR UPDATE SKIP LOCKED);

    UPDATE public.jobs SET status='queued', version=version+1, updated_at=clock_timestamp(), error_code=NULL
    WHERE id IN (SELECT id FROM public.jobs WHERE status='interrupted' AND available_at<=statement_timestamp()
        ORDER BY available_at LIMIT 32 FOR UPDATE SKIP LOCKED);
END;
$$;

REVOKE ALL ON FUNCTION claim_job(), cancel_job(uuid,integer), renew_job(uuid,uuid),
    finish_job(uuid,uuid,text), recover_jobs() FROM PUBLIC;
GRANT SELECT ON jobs, job_events TO ucap_api, ucap_worker;
GRANT INSERT (id,organization_id) ON jobs TO ucap_api;
GRANT EXECUTE ON FUNCTION cancel_job(uuid,integer) TO ucap_api;
GRANT EXECUTE ON FUNCTION claim_job(), renew_job(uuid,uuid), finish_job(uuid,uuid,text),
    recover_jobs() TO ucap_worker;
