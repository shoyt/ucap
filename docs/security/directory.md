# Directory authentication · 1b-02

Use only synthetic identities on an isolated host. The API is loopback HTTP in this development build. The directory connection uses LDAPS. Bootstrap always creates a local identity. The directory cannot create a UCAP user or grant itself a role.

## Reproduce the isolated run

From the repository root in Ubuntu with rootless Docker, run the following commands. They build the application and a disposable OpenLDAP server. The test creates a unique Compose project and removes its volumes on exit.

```bash
bash scripts/build.sh
docker build -t ucap-test-directory:1b tests/directory
bash tests/directory/test.sh
```

The [test overlay](../../tests/directory/compose.yaml) attaches only the API and directory to a private network. No LDAP port is published. OpenLDAP generates a temporary key, certificate and user password in memory. Only the public certificate is mounted in the API. No directory admin or shared bind password is needed. The [test](../../tests/directory/test.sh) provisions the example role, grants and mapping in the temporary database.

## Configuration and sign-in

In a trusted Compose override, set the API's `UCAP_LDAP_URL` to the approved LDAPS endpoint and mount its public CA bundle read-only at `/run/directory/ca.pem`. Omit the setting to disable LDAP. Keep directory addresses and trust roots under operator control. The server uses certificate and hostname validation, a two-second connection timeout and two seconds per LDAP operation. Keep the directory accessible only via the approved network. Do not use real credentials in the demo.

[Migration 006](../../db/006-directory.sql) preserves local account IDs, grants and verifiers. For each synthetic LDAP identity the operator provisions an independent account with provider `ldap`, normalized username, organization, exact user DN, entryUUID, required group DN, mapped role ID and null password fields including the profile. Grant the mapped role only the required asset scope. The API has no provisioning privileges. See the test for the precise SQL. This is a single-directory implementation with one group and role per account. Role and account administration through the public API remains open.

Use `POST /v1/session` with username, password and an explicit `provider` of `ldap`. The CLI accepts `--provider ldap` before the command. Omission still selects local. The login name is a UCAP alias. Directory DNs come only from provisioned records. A successful direct bind must also match the stored entryUUID and group member using LDAP compare operations. Neither the user nor a group can supply search filters or choose permissions. Only grants for the mapped role apply in the API and worker.

Unconfigured LDAP returns 400. Invalid credentials or failed membership checks return 401. Transport failures return 503. No failed LDAP request is retried through local login. Login windows and concurrency limits are separate by provider. Directory events record the provider without raw LDAP diagnostics.

## Limits

Directory membership is checked on sign-in. Directory-only changes may leave an existing session valid for its remaining lifetime of up to 15 minutes. Changing the UCAP mapping or disabling a directory user invalidates existing sessions on subsequent access. For immediate withdrawal also remove grants and cancel outstanding work. The worker rechecks local scope and mapped role but does not contact the directory. Local and directory accounts with the same alias have independent user IDs. Unprovisioned names can differ in timing and outage behavior from provisioned ones.

This run does not demonstrate Microsoft Active Directory, nested groups, multiple directory servers, automated synchronization or external directory password recovery. [Local administrator recovery](recovery.md) uses the trusted Compose host. LDAP outages do not prevent an existing local administrator from signing in.
