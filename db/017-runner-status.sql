-- The trusted host process reports only bounded operational state through the
-- existing worker command boundary. It does not acquire extra daemon access.
CREATE TABLE runner_status (
 id uuid PRIMARY KEY,
 state text NOT NULL CHECK(state IN ('ready','busy','unavailable')),
 seen_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
GRANT SELECT ON runner_status TO ucap_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON runner_status TO ucap_worker;
