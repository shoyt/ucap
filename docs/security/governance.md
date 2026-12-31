# Risk acceptance and remediation

Use synthetic tickets, accounts and justifications only. Decisions apply to one failed control in a single assessment and reference its evidence. A later assessment starts with its own history. No decision changes a finding, score, coverage, evidence or release gate. A closed ticket records human review. Run a new assessment to check a fix independently.

## Set up roles

In [Access administration](access.md), create separate roles and assign them to local users on the relevant asset. Include **Read assessments** and **Read evidence** in each role. Add **Read assets** if users need the asset name. No governance permission is granted by default.

| Permission | Responsibility |
| --- | --- |
| `remediation.manage` | Open or reopen a ticket and submit work for review. The person opening or reopening takes ownership. Any scoped manager can submit. |
| `remediation.review` | Return submitted work for changes or close it after review. |
| `risk.accept` | Accept eligible risk for a limited time or revoke an active acceptance. |

Review and acceptance require a different account from the assessment requester and every person who has opened, reopened or submitted work on that finding. Revocation remains available to any authorized risk officer. Keep these roles under separate human control. The system checks account IDs and cannot establish who controls each account. Service and LDAP accounts are excluded. Assessment sign-off uses its own permission.

## Work a finding

1. Sign in to **Assessment review**. Choose the failed assessment and expand the observation. Verify the asset, snapshot, control and evidence.
2. Select **Open remediation**. Enter a ticket such as `FIX-42`, a 10–500 character justification and a deadline of 1–30 days. Submit the change for review when ready. A reviewer can return it for changes or close it. Reopening starts a new deadline.
3. For a noncritical failure with current verified evidence, a risk officer can choose **Accept risk**. Enter a ticket, the rationale and a lifetime of 1–30 days. A day is 24 hours from the server decision time. UCAP checks current grants and recomputes the finding from authenticated evidence. Critical, unverified, unsupported and stale results cannot receive a new acceptance.
4. Use **Decision history** to inspect actors, times, ticket references, reasons and deadlines. A reviewer can still see a historical decision when evidence ages. An acceptance expires by server time or ends with **Revoke acceptance**. Refresh after expiry to get current actions. Remediation and risk have independent states. Closing remediation does not revoke acceptance.

## API

Use the same bearer session and asset permissions. Read `GET /v1/assessments/{assessmentId}/findings/{controlId}/governance` for the current version, available actions, risk and remediation status, owner, deadlines and ordered history. A control must have an original failed outcome. The API keeps history and revocation available when an old report can no longer be opened in the browser.

POST to the same path using a new UUID Idempotency-Key. For example, a risk officer can send the following for an eligible finding with no prior events.

~~~json
{
  "action": "accept",
  "expectedVersion": 0,
  "ticket": "RISK-81",
  "justification": "Exposure is limited to an isolated synthetic fixture during testing.",
  "days": 7
}
~~~

Only `accept`, `open` and `reopen` take days. Omit days for `submit`, `return`, `close` and `revoke`. Both workflows share a version per finding. Reuse the key only for an identical retry. After a conflict or uncertain response, reload the record before deciding whether another change is appropriate. Ticket syntax is checked locally. There is no external ticket integration.

Runtime roles cannot update or delete decision events. Events include a correlation ID. Justifications are stored as plain text in PostgreSQL and visible to authorized governance users. Do not enter secrets or confidential information. Database-owner tampering, cryptographic audit anchoring, automatic reminders and production policy approval are outside this checkpoint.
