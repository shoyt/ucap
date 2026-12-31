# ADR 003 · Durable jobs and assurance decisions

Accepted for implementation, 2026-12-31. Qualification remains in the [matrix](../../TODO.md).

## Delivery contract

PostgreSQL is the only service that owns scheduled work. A queue record identifies an immutable assessment, due time, status, attempt count, lease deadline, unique fencing token and last safe error. No target contents belong in jobs. A separate result transaction persists findings and outbox events. Retain an immutable history of transitions. Bound polling and the connection pool per process. Initially run one job per worker, at most two workers per installation. Limit pending work per organization and reject excess submissions.

* Commit registration and submission with an actor and organization scoped idempotency key and a digest of the validated request. Return the original identifier on replay, conflict on a different request. New assessments have distinct identities. Check expectedVersion on cancellation.
* Claim one due or expired job ordered by eligibility and ID with FOR UPDATE SKIP LOCKED. Use database time. Commit before collecting evidence. Renew only an unexpired matching lease. A worker killed after claim leaves recoverable work.
* Fence completion, failure, renewal and cancellation with row state and ownership checks. Expiry invalidates an attempt even before a new claimant arrives. Redispatch interrupted jobs within a bounded attempt budget with exponential backoff. Terminal failure earns no positive outcome. Lost acknowledgments can cause redelivery. Idempotent completion prevents duplicate durable effects.
* Stage objects before the final transaction. Lock and check the live claim before linking verified objects, results, state and outbox. Treat objects left behind after rollback as reconciliation inputs. No network call inside this transaction.

An authorized local review of CCS dispatcher, envelope and queue recovery decisions informed the split between claim and work, fencing and explicit rewrap. No CCS implementation, evidence, credentials or broker dependency is imported. Revisit queue technology only after measuring contention, table growth, retention, vacuum and connection pressure.

## Profile scoring v1

Use positive integer weights fixed by profile version. Include every applicable control and every unresolved applicability decision in the denominator. Exclude only explicitly approved justified exclusions. With no meaningful denominator withhold the score. Numerator credit requires a fully verified control with current, sufficient, intact linked evidence. Score = 10 × verified weight / denominator. Coverage = (verified + conclusively failed weight with current evidence) / denominator. Preserve exact weights and version. Round display only, to one decimal place.

Show exclusions, unknown applicability, stale, unsupported, missing and conflicting evidence separately. Prevent silent removal of controls by validating results against the immutable profile. Compare only like scopes. Gate v1 blocks critical failures and every unresolved, failed, stale or insufficient mandatory control. Accepted risk is separate and never increases the score. Report narrow observations only for their explicit profile, never generalize to an entire standard.
