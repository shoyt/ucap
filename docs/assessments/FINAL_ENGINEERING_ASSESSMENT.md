# Engineering assessment — pending qualification

**Prior SME baseline: 7.9/10 (source revision `1eb9266`).** This is not an updated score for the new candidate. The owner requires at least 9.0 per dimension and targets 10.0 based on verified applicable criteria. A prospective ninth feature-maturity dimension is also required; the historic eight-dimension baseline remains unchanged. The [objective rubric](ENGINEERING_SCORECARD.md) governs re-evaluation.

The new version-only API and profile-aware approval migrations are implementation changes; current full hosted qualification is pending. A first hosted attempt of the version-only change identified two formatting failures and stopped before the database and browser suite. Preserve that failed run: https://github.com/shoyt/ucap/actions/runs/53215712109.

At `c251da0`, the [next hosted run](https://github.com/shoyt/ucap/actions/runs/53216072013) passed the control plane, fresh installation, all eight reports, browser review and all supported profile approval checks, including missing, duplicate, foreign, failed and altered-control denials. The extended request sequence then reached the existing 180/minute source throttle (HTTP 429) during rotation. The test harness now waits for a new rate window without altering the production limit. Full regression remains pending.

Do not mark a gate verified without the required exact-revision evidence. Follow [traceability](REQUIREMENTS_TRACEABILITY.md), [security invariants](SECURITY_INVARIANTS.md), [remaining risks](REMAINING_RISKS.md) and [owner actions](OWNER_ACTIONS.md). Production and stable release remain on hold. Replace this assessment with the final candidate's measured status, not an invented score.
