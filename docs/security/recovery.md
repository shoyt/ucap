# Recover the original local administrator

This is a trusted-host operation for the synthetic deployment. Only a host operator authorized to control the database should perform it. It changes one local password. It cannot enable a disabled account, recreate a grant, change a directory password or reopen bootstrap. It requires the original bootstrap event and a current organization-wide Administrator grant. A directory outage does not prevent recovery.

1. Verify the intended Compose project, database and trusted application image. Install the current migrations and API together with `bash scripts/start.sh` before using this command. Never leave an older API running against a recovered database.
2. Confirm the change authorization and record the operator identity in a unique, non-secret ticket. Verify the account ID and name against the original provisioning record. On the trusted Ubuntu host, inspect the candidate with the following read-only query.

```bash
docker compose exec -T db psql -X -U postgres -d ucap -c \
  "SELECT u.id,u.username,u.disabled FROM users u JOIN identity_events e ON e.user_id=u.id WHERE e.event='bootstrap' AND u.provider='local'"
```

3. From the repository root run the command below with the confirmed UUID and ticket. Use 3–64 uppercase letters, digits, underscores or hyphens for the ticket, starting with a letter or digit. Supply the username and confirm a fresh 15–128 character synthetic password at the prompts. Never put passwords in shell arguments, tickets or logs.

```bash
python3 -I -B scripts/recover.py --user-id <uuid> --ticket <ticket>
```

4. Verify a fresh local login and the recovery record. If interrupted or uncertain, inspect the ticket before trying again. A duplicate ticket rolls back the entire operation. A denied database request consumes the ticket. Invalid input rejected before the database is not recorded there.

```bash
docker compose exec -T db psql -X -U postgres -d ucap -c \
  'SELECT ticket,occurred_at,operator_role,requested_id,succeeded,revoked_sessions FROM administrator_recoveries ORDER BY occurred_at DESC LIMIT 10'
```

If no non-echo password input is available, the interactive recovery command refuses to proceed. Piped credential JSON is bounded and duplicate members are rejected by the one-shot verifier. The host accepts only the exact three validated verifier fields in a bounded UTF-8 JSON response; ambiguous or invalid output stops before the database transaction. This response validation does not sandbox a compromised trusted host or local verifier image.

The one-shot verifier uses the bootstrap password policy and Argon2id inside a networkless container without mounted credentials. The operator pipes only validated verifier material and identifiers into PostgreSQL. A single database transaction replaces the verifier, advances the credential generation, revokes active sessions, clears the local throttle window and records the ticket. Authentication and authorization reject obsolete generations even if a prior sign-in finishes late. Existing jobs are not canceled.

The API, worker and bootstrap database roles cannot invoke the recovery function. The recorded database role identifies the shared operator connection. Associate it with controlled host and ticket logs. The database owner can alter these records. External audit anchoring, separation of operator duties, production secrets and self-service recovery remain outside this test.
