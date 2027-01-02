# UCAP JavaScript client 0.2.0

Use this private ESM package with Node 26.15.1 and UCAP's loopback v1 API from the same source revision. It supports the synthetic single-host deployment only. It has no runtime dependencies. The client accepts the literal IPv4 loopback host and disables redirects. Use only a trusted local server.

The 0.2.0 contract uses the integer `version` on version-guarded mutation requests. Update clients and the database migration together; obsolete field names are rejected. Earlier audit and idempotency receipts are preserved.

## Quickstart

Start from the installed UCAP checkout with a running disposable deployment. Use one local test account with registration, asset read, assessment start, assessment read and evidence read permissions. Keep the host's isolated runner separate from the application account.

1. Run `bash scripts/check-sdk.sh` at the repository root to generate declarations, test the transport, and verify installation in a clean temporary consumer. For a separate application run `npm pack ./sdk/javascript --ignore-scripts` after building, then install the resulting local tarball with npm. Nothing needs to be installed in the product being assessed.
2. Submit the pinned good snapshot. Set `UCAP_LOGIN_FILE` to a private file outside the checkout containing a disposable local login JSON object with username and password. Supply it over stdin. Use the actual mapped port if it differs.
3. Run the isolated assessment on the authorized host. Pass the returned assessment ID to the gate command.

```sh
base=http://127.0.0.1:3710/v1
result=$(node sdk/javascript/quickstart.mjs "$base" submit --authorize-read-only < "$UCAP_LOGIN_FILE")
ASSESSMENT_ID=$(printf %s "$result" | node -p 'JSON.parse(require("node:fs").readFileSync(0,"utf8")).assessmentId')
bash scripts/assess.sh
node sdk/javascript/quickstart.mjs "$base" gate "$ASSESSMENT_ID" < "$UCAP_LOGIN_FILE"
```

The quickstart accepts only its documented literal loopback URL and exact arguments. It checks both request IDs and explicit read-only authorization before reading the local login, limits strict UTF-8 standard input to 8 KiB, refuses an interactive terminal and rejects unexpected credential fields. It emits no successful result unless logout completes; gate success requires the complete retrieved evidence manifest to match the bound report. The launcher processes the next queued job. Use a fresh queue for this example. The gate waits up to two minutes. Exit 0 requires a passing report and matching retrieved evidence. Exit 1 means the report was blocked or inconsistent. Exit 2 means the check did not complete. Treat all nonzero exits as a failed CI check. The disposable system suite automates the example and checks both passing and blocked results.

## Application use

```js
import { Ucap } from "@ucap/client";

export async function submit(baseUrl, login, registrationKey, startKey) {
  const client = await Ucap.login({ baseUrl }, login);
  try {
    const asset = await client.register(
      { name: "Orders", fixture: "good", authorizeReadOnly: true },
      { key: registrationKey }
    );
    return await client.start(asset.id, { key: startKey });
  } finally {
    await client.logout();
  }
}
```

Generate two distinct UUIDs with `randomUUID()` and save the pair before submission. Pass the same pair for an uncertain retry of the same operation. The shipped example accepts a final comma-separated pair on submit and writes the pair to stderr before registration. New keys mean new intent. Never reuse a key for a changed body.

Two example invocations use one account, two logins and two logouts. The successful path requires four domain calls (register, start, wait, evidence) and one host runner invocation. Waiting may issue multiple assessment reads. The CI replay check adds one extra submission. Login attempts are rate limited. The package also exposes assets, asset, assessment and versioned cancel. Pass an AbortSignal to stop waiting locally. Request, retry-backoff and polling deadlines preserve the original abort reason; elapsed timeouts surface as TimeoutError, and a caller-provided cancellation reason is retained. Canceling a queued job requires the explicit cancel method and current version.

Request timeout defaults to 12 seconds across attempts. GET and keyed mutations retry once on a transport error or HTTP 502, 503 or 504. Login, logout, cancellation, authorization failures, rate limits and conflicts are never automatically retried. Inspect UcapError status, code and correlationId. Keep credentials, tokens and evidence out of logs. The SDK generates transport types from OpenAPI during build. The API applies runtime validation and authorization. The client neither evaluates targets nor grants trust. There is no public registry release, external repository support, webhook integration or evidence upload in this version.
