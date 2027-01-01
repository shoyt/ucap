# Scheduled checks for pinned assets

Use one service account per approved asset. Grant asset.read and assessment.start on that asset only. For expiry events add assessment.read and evidence.read. Store its short-lived token in a restricted credential file outside the checkout. Rotate the credential before expiry and revoke it when retiring the schedule. Never place the token in arguments, a timer definition or logs.

After installation, choose the UUID and snapshot digest shown in the asset registry. From the repository root on the loopback API host, use the following commands with your values.

```sh
python3 -I -B scripts/reassess.py "$asset" "$digest" --every-hours 6 < "$credential_file"
python3 -I -B scripts/reassess.py "$asset" "$digest" --expired "$assessment" < "$credential_file"
```

Invoke the first command from a trusted host timer. For example, a cron entry running at minute 5 of every hour can call the following operator-owned wrapper. Replace the placeholders locally.

```sh
#!/bin/sh
set -eu
cd /opt/ucap
exec /usr/bin/python3 -I -B scripts/reassess.py ASSET_UUID SNAPSHOT_SHA256 --every-hours 6 < /run/credentials/ucap-schedule
```

The interval flag defines UTC windows anchored at the Unix epoch. Within each window the same actor, asset, digest and interval reuse a single request key. Missed windows are not replayed. The second command targets one completed assessment on that asset. A fresh report is skipped. A stale report can produce one submission per actor and original assessment. The two triggers have independent keys. Choose the appropriate trigger for each deployment. Retries return the same assessment even if it failed. Review failures before making a new manual request.

The host timer only submits work. Run the trusted host dispatcher separately with `bash scripts/assess.sh --serve` under an approved user supervisor; the existing one-job `bash scripts/assess.sh` remains a diagnostic/manual alternative. See [operations](operations.md#trusted-host-dispatcher). The timer is not a persistent scheduler: missed windows are not replayed, and no readiness guarantee is implied. No timer is installed or enabled by the test suite. Both the client and service check snapshot scope. A changed catalog pin requires a separate review and registration. Removing the actor's grant prevents future submissions and the worker rechecks authorization before publication. Revoking a credential alone prevents new authenticated calls. It does not cancel already submitted jobs.

## Queue measurement

The PostgreSQL queue test submits 40 concurrent requests through an eight-connection pool. It requires exactly 32 admissions under one organization and eight quota denials, then two concurrent claims. It forces one lease to expire, rejects the stale completion, advances the retry delay and checks that all 32 jobs finish. The queue.json artifact records accepted-request latency percentiles, elapsed time, recovery call duration, hardware limits and peak cgroup memory for the lifetime of the database container. The test uses synthetic transactions and excludes evaluator processing. It does not estimate end-to-end assessment capacity or actual lease waiting time.
