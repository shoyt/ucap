#!/usr/bin/env bash
# Trusted host only. Return aggregate counts across this single deployment.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(docker context show) == rootless ]] || { echo "Use rootless Docker" >&2; exit 1; }
docker compose exec -T db psql -XAtq -U postgres -d ucap -v ON_ERROR_STOP=1 <<'SQL'
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL search_path=pg_catalog;
SELECT json_build_object(
  'observedAt',now(),
  'recentWorkers',(SELECT count(*) FROM public.worker_status WHERE seen_at>now()-interval '12 seconds'),
  'jobs',(SELECT coalesce(json_object_agg(status,n),'{}'::json)
          FROM (SELECT status,count(*) n FROM public.jobs GROUP BY status) j),
  'oldestQueuedSeconds',(SELECT floor(extract(epoch FROM now()-min(created_at))) FROM public.jobs WHERE status='queued'),
  'expiredLeases',(SELECT count(*) FROM public.jobs WHERE status='running' AND lease_until<=now()),
  'evidence',(SELECT coalesce(json_object_agg(state,n),'{}'::json)
              FROM (SELECT state,count(*) n FROM public.evidence_objects GROUP BY state) e),
  'olderKeyDependencies',(SELECT count(*) FROM public.evidence_objects o
                          JOIN public.evidence_key_versions k ON k.version=o.key_version
                          WHERE NOT k.active AND o.state<>'deleted'),
  'latestRotation',(SELECT state FROM public.rotations ORDER BY target DESC LIMIT 1),
  'serviceCredentialsExpiringWithinDay',(SELECT count(*) FROM public.sessions
      WHERE service AND revoked_at IS NULL AND expires_at>now() AND expires_at<=now()+interval '1 day')
);
COMMIT;
SQL
