# Access administration

Use synthetic identities and assets on a trusted, loopback-only development host. Run `bash scripts/start.sh` in Ubuntu to build the current image and apply migrations. The bootstrap administrator receives the reserved `access.manage` permission through the organization-wide Administrator role. The administration API requires an enabled local operator with this permission and a live session. The API cannot issue this permission or modify a protected grant. Use [host recovery](recovery.md) if the original administrator loses the password.

## Browser workflow

After [local setup and bootstrap](../../README.md#run-locally), open http://127.0.0.1:3710/ on the same host. Sign in with the local administrator. Open **Roles & permissions** and create a role with **Read assets**. In **Users**, create a synthetic user, select **Add grant** and choose the role. Choose a specific asset to narrow access. Organization scope covers all assets.

In **Teams**, select **Create team**, name the team and select local members. Use **Add grant** to pair each role with an asset. Save and check the inherited assignments in **Users**. Edit the team to remove a member or grant. Existing sessions pick up changes at the next permission check. Direct grants and grants through other teams remain in effect. Disabling a user blocks access and preserves membership for reactivation.

For a machine identity, register a synthetic asset first. In **Service accounts**, create the account and assign the role and asset. Select **Issue token**, choose the lifetime and save the token before closing the dialog. Rotation invalidates the previous token. Use **Revoke** to stop further requests and check **Activity** for the change. Sign out explicitly to revoke the administrator session. Reloading clears the browser's in-memory token but does not revoke it on the server.

## API workflow

Sign in through `POST /v1/session` and use the bearer token on every request. The [OpenAPI contract](../../contracts/openapi.json) defines the exact request and response shapes. Each mutation requires a new UUID `Idempotency-Key`. Reuse it only for an identical retry. Updates include the current integer `expectedVersion`. Refresh the snapshot on HTTP 409. The server serializes changes per organization and commits the audit event in the same transaction.

| Under /v1/admin | Operation |
| --- | --- |
| GET /access | Current actor ID, roles, delegable permissions, accounts, teams, scopes, assets and latest 25 changes in the actor's organization |
| POST /roles and PUT /roles/{id} | Create or rename a role and replace its permissions. An empty list removes all authority. |
| POST /teams and PUT /teams/{id} | Supply a name, memberIds and grants. Updates replace the full membership and grant lists and require expectedVersion. Empty lists clear membership or access. |
| POST /users | Create a local identity with lowercase username, unique 15–128 character password and explicit grants. An empty list gives no resource access. |
| PUT /users/{id} | Replace grants and enabled state. Existing sessions become invalid. Directory users can receive only their provisioned mapped role. |
| POST /service-accounts and PUT /service-accounts/{id} | Create or edit a passwordless account. Changes invalidate its tokens. |
| POST /service-accounts/{id}/credentials | Issue or rotate a bearer token for 1–30 days with at least one asset grant. |
| POST /service-accounts/{id}/revocations | Revoke the current credential without deleting the account or audit history. |

1. Create a role with `{"name":"Report readers","permissions":["asset.read","assessment.read"]}`. Save its returned ID.
2. Select an asset ID from the snapshot. Each grant pairs a role ID and an asset ID. Only human accounts may use a null asset for organization-wide access. Registration requires organization scope. The fixed permission catalog reflects implemented operations. A new role never creates new operations.
3. Create a service account with `{"username":"reports","grants":[{"roleId":"<role UUID>","assetId":"<asset UUID>"}]}`. Use its ID and version to issue a credential with `{"expectedVersion":1,"days":7}`.
4. Save the returned token immediately in an approved secret store. Only its digest is persisted. An identical retry confirms the original version and omits the token. If delivery is uncertain, reload the current version and rotate again. Call the regular asset or assessment API with this token, never a login password.
5. Revoke or disable access when no longer needed. Changing role permissions applies to existing grants on subsequent permission checks. The worker checks current grants at dispatch, on each heartbeat and at finalization. If the requester loses the last applicable assessment.start grant, the next heartbeat refuses renewal. When the launcher reports an interruption and the worker confirms the lost grant on a live attempt, the job fails with SCOPE_REVOKED. A missing heartbeat by itself does not prove revocation. Revoking a token alone does not cancel work already submitted.

Teams accept up to 100 local members and 32 asset-specific grants. Operators, protected accounts, service identities and LDAP identities are excluded. A team cannot confer administrator privileges or organization-wide registration. The access snapshot keeps direct grants on accounts and inherited grants on teams.

The initial console supports up to 500 each of accounts, teams, roles and assets per organization and 32 grants per edit. Oversized snapshots fail explicitly. Use disablement and permission removal to preserve identities and history. Administrator delegation, directory mapping provisioning, general password reset and approval workflows remain separate work. The audit records contain actor, target, change details excluding credentials, request and correlation identifiers, version and time. Database-owner tampering and external audit anchoring remain outside this verification.
