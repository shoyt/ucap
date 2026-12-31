CREATE TABLE organizations (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL);
CREATE TABLE worker_status (id uuid PRIMARY KEY, seen_at timestamptz NOT NULL);
GRANT SELECT ON organizations TO ucap_api,ucap_worker,ucap_bootstrap;
GRANT INSERT ON organizations TO ucap_bootstrap;
GRANT SELECT ON worker_status TO ucap_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON worker_status TO ucap_worker;
