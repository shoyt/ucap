# Access administration

Use synthetic identities and assets on a trusted, loopback-only development host. Run `bash scripts/start.sh` in Ubuntu to build the current image and apply migrations. The bootstrap administrator receives the reserved `access.manage` permission through the organization-wide Administrator role. The administration API requires an enabled local operator with this permission and a live session. The API cannot issue this permission or modify a protected grant. Use [host recovery](recovery.md) if the original administrator loses the password.

## Browser workflow

After [local setup and bootstrap](../../README.md#run-locally), open http://127.0.0.1:3710/ on the same host. Sign in with the local administrator. Open **Roles & permissions** and create a role with **Read assets**. In **Users**, create a synthetic user, select **Add grant** and choose the role. Choose a specific asset to narrow access. Organization scope covers all assets.

In **Teams**, select **Create team**, name the team and select local members. Use **Add grant** to pair each role with an asset. Save and check the inherited assignments in **Users**. Edit the team to remove a member or grant. Existing sessions pick up changes at the next permission check. Direct grants and grants through other teams remain in effect. Disabling a user blocks access and preserves membership for reactivation.

For a machine identity, register a synthetic asset first. In **Service accounts**, create the account and assign the role and asset. Select **Issue token**, choose the lifetime and save the token before closing the dialog. Rotation invalidates the previous token. Use **Revoke** to stop further requests and check **Activity** for the change. Sign out explicitly to revoke the administrator session. Reloading clears the browser's in-memory token but does not revoke it on the server.

## API workflow

Sign in through `POST /v1/session` and use the bearer token on every request. The [OpenAPI contract](../../contracts/openapi.json) defines the exact request and response shapes. Each mutation requires a new UUID `Idempotency-Key`. Reuse it only for an identical retry. Updates include the current integer `version`. Refresh the snapshot on HTTP 409. The server serializes changes per organization and commits the audit event in the same transaction.

| Under /v1/admin | Operation |
| --- | --- |
| GET /access | Current actor ID, roles, delegable permissions, accounts, teams, scopes, assets and latest 25 changes in the actor's organization |
| POST /roles and PUT /roles/{id} | Create or rename a role and replace its permissions. An empty list removes all authority. |
| POST /teams and PUT /teams/{id} | Supply a name, memberIds and grants. Updates replace the full membership and grant lists and require version. Empty lists clear membership or access. |
| POST /users | Create a local identity with lowercase username, unique 15–128 character password and explicit grants. An empty list gives no resource access. |
| PUT /users/{id} | Replace grants and enabled state. Existing sessions become invalid. Directory users can receive only their provisioned mapped role. |
| POST /service-accounts and PUT /service-accounts/{id} | Create or edit a passwordless account. Changes invalidate its tokens. |
| POST /service-accounts/{id}/credentials | Issue or rotate a bearer token for 1–30 days with at least one asset grant. |
| POST /service-accounts/{id}/revocations | Revoke the current credential without deleting the account or audit history. |

1. Create a role with `{"name":"Report readers","permissions":["asset.read","assessment.read"]}`. Save its returned ID.
2. Select an asset ID from the snapshot. Each grant pairs a role ID and an asset ID. Only human accounts may use a null asset for organization-wide access. Registration requires organization scope. The fixed permission catalog reflects implemented operations. A new role never creates new operations.
3. Create a service account with `{"username":"reports","grants":[{"roleId":"<role UUID>","assetId":"<asset UUID>"}]}`. Use its ID and version to issue a credential with `{"version":1,"days":7}`.
4. Save the returned token immediately in an approved secret store. Only its digest is persisted. An identical retry confirms the original version and omits the token. If delivery is uncertain, reload the current version and rotate again. Call the regular asset or assessment API with this token, never a login password.
5. Revoke or disable access when no longer needed. Changing role permissions applies to existing grants on subsequent permission checks. The worker checks current grants at dispatch, on each heartbeat and at finalization. If the requester loses the last applicable assessment.start grant, the next heartbeat refuses renewal. When the launcher reports an interruption and the worker confirms the lost grant on a live attempt, the job fails with SCOPE_REVOKED. A missing heartbeat by itself does not prove revocation. Revoking a token alone does not cancel work already submitted.

Teams accept up to 100 local members and 32 asset-specific grants. Operators, protected accounts, service identities and LDAP identities are excluded. A team cannot confer administrator privileges or organization-wide registration. The access snapshot keeps direct grants on accounts and inherited grants on teams.

A successful administrative response must confirm an exact resource ID, the next `version`, and a boolean replay indicator. The runtime OpenAPI response contract permits a credential and its expiry only for fresh credential issuance; replays and unrelated administrative operations must omit both. The browser independently checks that receipt before marking the write successful or displaying the one-time token. A malformed response is treated as an uncertain write. For an interrupted administrative write, the editor freezes all original fields. **Retry original request** sends its original method, payload, version and idempotency key, retained only in the mounted editor's memory. A correctable rejection such as a duplicate name on an initial attempt allows correction with a new key. An actual version conflict, idempotency conflict or permission denial freezes the stale editor and requires closing and refreshing. The console never silently substitutes a new version or overwrites a concurrent edit. After an ambiguous outcome, close and refresh instead of altering that request. An already completed credential issuance or rotation confirms the original result but never returns the token again; rotate explicitly against the refreshed version if the token was lost. Closing an uncertain editor refreshes the access snapshot before enabling new actions.

Signing out immediately clears the browser's in-memory session. A successful server revocation, or a definitive unauthorized response indicating the token is no longer usable, needs no additional warning. If the revocation response cannot be confirmed, the sign-in screen shows an explicit warning even when the response arrives after that screen is displayed. A late response from a previous sign-in cannot change the state of a newer successful session. If an administrator workspace login is rejected after token issuance, the browser also reports any unconfirmed cleanup of that token. No token is written to browser storage.

The initial console supports up to 500 each of accounts, teams, roles and assets per organization and 32 grants per edit. Oversized snapshots fail explicitly. Use disablement and permission removal to preserve identities and history. Administrator delegation, directory mapping provisioning, general password reset and approval workflows remain separate work. The audit records contain actor, target, change details excluding credentials, request and correlation identifiers, version and time. Database-owner tampering and external audit anchoring remain outside this verification.

## Sign off on a completed assessment

Create a reviewer role with **Read assessments**, **Read evidence** and **Approve assessments (local reviewers)**. Grant it on the relevant asset to a separate local user. No account receives approval authority by default. Keep reviewer credentials under separate control. UCAP checks distinct account IDs and cannot establish that different people control those accounts.

### Browser review

Sign out of administration. Select **Assessment review** under **Workspace** and sign in as the local reviewer. The list uses `GET /v1/reviews` and includes up to 50 recently collected completed assessments across assets with assessment and evidence read permissions plus either approval or [finding governance](governance.md) authority. Add **Read assets** to show asset names. Without it, the list displays **Restricted asset** and a short assessment ID. Refresh to pick up changes.

Choose a report. Read the profile, scope limitations, gate, score and coverage. Expand **Observation** under each control and **Evidence source** to inspect the evaluator, evidence ID and snapshot digest. For an eligible passing assessment, enter a synthetic review ticket such as `QA-456` and select **Approve assessment**. After a connection error, refresh to check for an existing record before retrying. A previous approval stays visible when the current gate is blocked by age. If evidence fails verification, the report cannot be opened.

### API review

1. As the reviewer, inspect the current report with `GET /v1/assessments/{assessmentId}` and the referenced evidence. Use the assessment's version for the next request.
2. Send `POST /v1/assessments/{assessmentId}/approval` with a fresh UUID Idempotency-Key and a body such as `{"version":3,"ticket":"QA-123"}`. Use a non-secret synthetic ticket. UCAP validates the format only. The API checks current permissions, reads authenticated evidence and recomputes the gate. Only a completed, fresh, passing report can receive an approval. The final database gate verifies the exact versioned profile control set and record context; both two-control and three-control passing profiles are eligible.
3. An identical retry returns the original record while the report and permissions remain eligible. A second approval or changed request conflicts. After an uncertain response, use `GET /v1/assessments/{assessmentId}/approval` with assessment and evidence read access to check the recorded reviewer, evidence, ticket, job version and time.

Approval records preserve historical review. Always read the current assessment separately before a release decision. Aging or damaged evidence still blocks the gate. This operation cannot change findings, accept risk or authorize deployment.

## Asset registry

Select **Asset registry** at local sign-in. The registry shows the latest 100 registrations with effective asset read access. Search filters that list by name, fixture or ID. The console indicates when additional registrations exist. Check the asset ID and pinned digest before requesting an assessment.

Assessment history lists the ten latest requests for the selected asset when the account has assessment read access. The status describes execution. Inspect authenticated evidence and findings before drawing conclusions. A user with permission to start assessments can choose **Start assessment** and confirm with **Queue assessment**. The authorized trusted-host runner consumes queued assessments using the isolated procedure; a one-job operator dispatch is also supported. Use **Refresh assets** to see progress. A lost or malformed receipt leaves the outcome uncertain: retry the existing confirmation to reuse its request identifier. **Dismiss and refresh** discards the identifier but withholds new mutation controls until a fresh authorized history read succeeds. Check that history before requesting another assessment. Signing out discards mounted pending state.

The corresponding `GET /v1/assets` response contains `assets` and `truncated`. Each asset includes read and start capabilities and scoped history. The server rechecks access when a request is submitted. Unavailable history is distinct from an empty history. Registry visibility alone confers no access to evidence.

### Request summary and evidence

The summary counts the latest request per asset in the current search results. **In progress** includes queued and running jobs. **Failed or interrupted** describes execution errors. **Restricted history** means the session lacks assessment read permission for that asset. Choose a count to filter the list. The summary covers only the visible registrations and does not measure control compliance.

Choose **Inspect findings** on a completed request with assessment and evidence read access. The application requests the report, authenticated observations and existing approval again. Expand a control's observation for its detail and limitations. Expand **Evidence source** for the evaluator, runtime, image, snapshot, authorization, retention and object identifiers. This view is read-only. Decisions remain in **Assessment review**. A historical approval can coexist with a blocked gate after evidence ages.

### Recover an interrupted read

Open **Inspect findings** with Enter. If the evidence response is interrupted, the screen withholds the result until a new read succeeds. Choose **Retry** to repeat the authorized report, evidence and approval reads. Retry sends no decision. Press Escape to return to the history entry. If access has been removed, refresh the registry. Treat persistent integrity failures as unavailable evidence and investigate the deployment before relying on that assessment.
