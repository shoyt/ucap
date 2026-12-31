#!/usr/bin/env bash
set -euo pipefail
cd /migrations
export PSQL_HISTORY=/dev/null
sql() { psql -X -q -v ON_ERROR_STOP=1 -U postgres -d ucap "$@"; }
for role in api worker bootstrap; do
  export ROLE_PASSWORD=$(cat "/run/$role/password")
  [[ "$ROLE_PASSWORD" =~ ^[a-f0-9]{64}$ ]]
  sql -v role="ucap_$role" <<'SQL'
\getenv password ROLE_PASSWORD
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'role', :'password')
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname=:'role') \gexec
SQL
  unset ROLE_PASSWORD
done
sql <<'SQL'
REVOKE ALL ON DATABASE ucap FROM PUBLIC;
GRANT CONNECT ON DATABASE ucap TO ucap_api, ucap_worker, ucap_bootstrap;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE TABLE IF NOT EXISTS schema_history (name text PRIMARY KEY, digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now());
SQL
for file in [0-9]*.sql; do
  [[ "$file" =~ ^[0-9]{3}-[a-z-]+\.sql$ ]]
  hash=$(sha256sum "$file" | cut -d' ' -f1)
  sql -v file="$file" -v hash="$hash" <<'SQL'
BEGIN;
SET LOCAL lock_timeout='5s';
LOCK TABLE schema_history IN EXCLUSIVE MODE;
SELECT EXISTS (SELECT FROM schema_history WHERE name=:'file' AND digest=:'hash') AS applied \gset
\if :applied
\else
  INSERT INTO schema_history(name,digest) VALUES(:'file',:'hash');
  \i :file
\endif
COMMIT;
SQL
  echo "Verified $file"
done
